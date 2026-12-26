package com.oriontv.audiovolume

import android.Manifest
import android.content.pm.PackageManager
import android.media.audiofx.AudioEffect
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Visualizer
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import java.net.URL
import java.util.ArrayDeque
import java.util.Collections
import java.util.IdentityHashMap
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.HttpsURLConnection
import kotlin.math.abs

/**
 * Loudness normalization module that prefers attaching effects to the active
 * expo-av player's real audio session ID (obtained via bounded view-tree
 * traversal + reflection on `VideoView.mPlayerData.getAudioSessionId()`),
 * falling back to global output-mix session 0 when no player session is found.
 *
 * Parameter values mirror `AUDIO_VOLUME_PARAMS` in `services/audioVolume.ts`
 * (single source of truth).
 *
 * v15: Strong compression normalization via DynamicsProcessing only (SDK >= 28):
 *   inputGain -> PreEQ(off) -> MBC(1 band, cutoff 20000 full-band) -> PostEQ(off) -> Limiter.
 *
 * Rationale:
 * - Threshold is dBFS after inputGain/preGain (v14 effective thresholds were -36/-44,
 *   but ratio 3/4 was too low). v15 zeroes inputGain so threshold maps directly to input
 *   (-38/-40 dBFS) without pre-boosting ad peaks by +10/+14 dB.
 * - Ratio 12/16 compresses both dialogue and ads well above threshold toward output
 *   differences around (input diff / ratio); postGain makeup (+23/+29 dB) restores
 *   dialogue roughly to v14 loudness (~+15.7/+19.6 dB estimated).
 * - Attack 3ms catches ad onset; release 400/500ms reduces dialogue pumping and music
 *   breathing (trade-off: background stays ducked ~0.5s after loud passages, flattened
 *   dynamics, noise floor raised in pauses by makeup gain).
 * - Knee 10dB soft knee; limiter -3.5dB / ratio 20 on both modes handles peaks only.
 * - LoudnessEnhancer stacking is removed because LE is a separate insert effect whose
 *   gain bypasses MBC compression ratio (actual order depends on system effect chain),
 *   amplifying dialogue and ads equally.
 * - Fallback: ONLY when DynamicsProcessing fails or SDK < 28, falls back to conservative
 *   LoudnessEnhancer (800 / 1200 mB). That path has NO MBC, so ad suppression is limited
 *   and ads will still be amplified equally.
 *
 * v16: Closed-loop dynamic loudness ducking (Visualizer AGC) on top of v15 static DynamicsProcessing.
 *
 * Static DynamicsProcessing parameters remain identical to v15 (inputGain 0, threshold -38/-40,
 * ratio 12/16, makeup +23/+29, limiter -3.5). When SDK >= 28, DynamicsProcessing succeeds,
 * player sessionId > 0, and RECORD_AUDIO is granted, a Visualizer samples the session waveform
 * every 50ms on a dedicated HandlerThread and feeds `AgcController` to dynamically duck
 * `dynamicsProcessing.setInputGainAllChannelsTo(gainDb)` within [-20, 0] dB.
 *
 * Status strings:
 * - `dynamics+agc@session`: static DP + Visualizer AGC active on player session
 * - `dynamics@session|agc-denied`: static DP active, RECORD_AUDIO not granted
 * - `dynamics@session|agc-unavailable` / `dynamics@global|agc-unavailable`: static DP active, AGC unavailable
 * - `loudness@session|agc-unavailable` / `loudness@global|agc-unavailable`: LE fallback, AGC unavailable
 * - `off` / `error:...`: unchanged
 */
class AudioVolumeModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private data class ModeParams(
    val inputGainDb: Float,
    val mbcThresholdDb: Float,
    val mbcRatio: Float,
    val mbcAttackMs: Float,
    val mbcReleaseMs: Float,
    val mbcKneeWidthDb: Float,
    val mbcPreGainDb: Float,
    val mbcPostGainDb: Float,
    val mbcCutoffHz: Float,
    val mbcNoiseGateThresholdDb: Float,
    val mbcExpanderRatio: Float,
    val limiterThresholdDb: Float,
    val limiterRatio: Float,
    val limiterAttackMs: Float,
    val limiterReleaseMs: Float,
    val limiterPostGainDb: Float,
    val loudnessGainMb: Int
  )

  private val lock = Any()
  private val commandSeq = AtomicLong(0L)
  @Volatile private var dynamicsProcessing: DynamicsProcessing? = null
  private var loudnessEnhancer: LoudnessEnhancer? = null
  private var activeAudioSessionId: Int? = null
  private var activeMode: String? = null
  private var activeParams: ModeParams? = null

  private var agcController: AgcController? = null
  @Volatile private var agcVisualizer: Visualizer? = null
  @Volatile private var agcSessionId: Int = GLOBAL_AUDIO_SESSION_ID
  private var agcThread: HandlerThread? = null
  private var agcHandler: Handler? = null
  @Volatile private var agcRunning: Boolean = false
  @Volatile private var agcGeneration: Long = 0L
  @Volatile private var lastAppliedGainDb: Double = 0.0
  @Volatile private var lastLoggedGainDb: Double = 0.0
  private var consecutiveWaveformErrors: Int = 0

  override fun getName(): String = MODULE_NAME

  @ReactMethod
  fun applyMode(mode: String?, promise: Promise) {
    val mySeq = commandSeq.incrementAndGet()
    try {
      val normalized = mode?.trim()?.lowercase(Locale.US)
      val targetParams = when (normalized) {
        MODE_OFF -> {
          val status = synchronized(lock) {
            if (commandSeq.get() != mySeq) {
              STATUS_STALE
            } else {
              releaseInternal()
              MODE_OFF
            }
          }
          promise.resolve(status)
          return
        }
        MODE_STANDARD -> STANDARD_PARAMS
        MODE_BALANCED -> BALANCED_PARAMS
        MODE_STRONG -> STRONG_PARAMS
        else -> {
          val status = synchronized(lock) {
            if (commandSeq.get() != mySeq) {
              STATUS_STALE
            } else {
              releaseInternal()
              "error:invalid_mode"
            }
          }
          promise.resolve(status)
          return
        }
      }

      // Resolve player audio session ID outside `lock` to avoid lock-order deadlock with UI thread.
      val targetSessionId = resolvePlayerAudioSessionId()
      val status = synchronized(lock) {
        if (commandSeq.get() != mySeq) {
          Log.i(TAG, "applyMode ignored stale seq=$mySeq current=${commandSeq.get()} mode=$normalized")
          STATUS_STALE
        } else {
          applyActiveParamsLocked(normalized, targetParams, targetSessionId)
        }
      }
      if (status != STATUS_STALE) {
        Log.i(TAG, "applyMode mode=$normalized sessionId=$targetSessionId status=$status")
      }
      promise.resolve(status)
    } catch (t: Throwable) {
      Log.w(TAG, "applyMode failed for mode=$mode", t)
      promise.resolve(formatError(t))
    }
  }

  @ReactMethod
  fun getTrustDiagnostics(promise: Promise) {
    try {
      // Ensure the composite manager exists so diagnostics reflect real state.
      com.oriontv.network.CompositeTrustManager.getOrCreate(reactApplicationContext)
      promise.resolve(com.oriontv.network.CompositeTrustManager.getDiagnostics())
    } catch (t: Throwable) {
      promise.resolve("enabled=false;loadError=" + t.javaClass.simpleName)
    }
  }

  @ReactMethod
  fun selfCheckFfzyTlsNative(promise: Promise) {
    val appCtx = reactApplicationContext
    Thread({
      var conn: HttpsURLConnection? = null
      try {
        val tm = com.oriontv.network.CompositeTrustManager.getOrCreate(appCtx)
        val sslFactory = com.oriontv.network.CompositeTrustManager.createSslSocketFactory(tm)
        val url = URL(FFZY_SELF_CHECK_URL)
        conn = (url.openConnection() as HttpsURLConnection).apply {
          sslSocketFactory = sslFactory
          requestMethod = "GET"
          connectTimeout = FFZY_SELF_CHECK_TIMEOUT_MS
          readTimeout = FFZY_SELF_CHECK_TIMEOUT_MS
          instanceFollowRedirects = false
          useCaches = false
          setRequestProperty("User-Agent", "Mozilla/5.0")
        }
        val code = conn.responseCode
        promise.resolve("TLS OK (HTTP $code)")
      } catch (t: Throwable) {
        promise.resolve("TLS 失敗 (${formatThrowableChain(t)})")
      } finally {
        try {
          conn?.disconnect()
        } catch (_: Throwable) {
          // Ignore disconnect errors
        }
      }
    }, "FfzyTlsSelfCheck").start()
  }

  private fun formatThrowableChain(root: Throwable): String {
    val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
    val parts = ArrayList<String>()
    var current: Throwable? = root
    var depth = 0
    while (current != null && depth < 6 && seen.add(current)) {
      val msg = (current.message ?: "")
        .replace('\n', ' ')
        .replace('\r', ' ')
        .take(100)
      val part = if (msg.isNotEmpty()) "${current.javaClass.simpleName}: $msg" else current.javaClass.simpleName
      parts.add(part)
      current = current.cause
      depth += 1
    }
    return parts.joinToString(" <- ").take(320)
  }

  @ReactMethod
  fun release(promise: Promise) {
    val mySeq = commandSeq.incrementAndGet()
    try {
      val status = synchronized(lock) {
        if (commandSeq.get() != mySeq) {
          Log.i(TAG, "release ignored stale seq=$mySeq current=${commandSeq.get()}")
          STATUS_STALE
        } else {
          releaseInternal()
          MODE_OFF
        }
      }
      promise.resolve(status)
    } catch (t: Throwable) {
      Log.w(TAG, "release failed", t)
      promise.resolve(formatError(t))
    }
  }

  override fun invalidate() {
    commandSeq.incrementAndGet()
    synchronized(lock) {
      releaseInternal()
    }
    super.invalidate()
  }

  @Suppress("OVERRIDE_DEPRECATION")
  override fun onCatalystInstanceDestroy() {
    commandSeq.incrementAndGet()
    synchronized(lock) {
      releaseInternal()
    }
    super.onCatalystInstanceDestroy()
  }

  private fun applyActiveParamsLocked(mode: String, params: ModeParams, sessionId: Int): String {
    val prevSessionId = activeAudioSessionId
    val safeSessionId = if (sessionId > 0) sessionId else GLOBAL_AUDIO_SESSION_ID
    val suffix = if (safeSessionId > 0) SESSION_SUFFIX_PLAYER else SESSION_SUFFIX_GLOBAL
    val isSameMode = activeMode == mode
    val hasPermission = safeSessionId > 0 && hasRecordAudioPermission()
    val canKeepVisualizer =
      isSameMode &&
        agcRunning &&
        agcVisualizer != null &&
        safeSessionId > 0 &&
        agcSessionId == safeSessionId &&
        hasPermission
    val preservedGainDb =
      if (isSameMode && safeSessionId > 0 && hasPermission) {
        agcController?.gainDb ?: 0.0
      } else {
        0.0
      }

    if (prevSessionId != null && prevSessionId != safeSessionId) {
      Log.i(
        TAG,
        "Session transition $prevSessionId -> $safeSessionId (mode=$mode, sameMode=$isSameMode, preservedGainDb=$preservedGainDb)"
      )
    }

    if (!isSameMode) {
      stopAgcLocked(resetController = true, reason = "mode_change")
    } else if (!canKeepVisualizer) {
      val keepControllerState = safeSessionId > 0 && hasPermission && agcController != null
      stopAgcLocked(
        resetController = !keepControllerState,
        reason = if (keepControllerState) "session_change" else "reapply_no_agc"
      )
    }

    // Always disable & release prior DP/LE before attaching to safeSessionId to prevent
    // lingering effects on an old session or accidental double gain.
    releaseEffectsLocked()
    activeMode = mode

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val initialInputGainDb = preservedGainDb.toFloat()
      val dpStatus = tryApplyDynamicsProcessingLocked(params, safeSessionId, initialInputGainDb)
      if (dpStatus == STATUS_DYNAMICS) {
        activeAudioSessionId = safeSessionId
        lastAppliedGainDb = initialInputGainDb.toDouble()

        if (safeSessionId <= 0) {
          stopAgcLocked(resetController = true, reason = "global_session")
          return "$STATUS_DYNAMICS$suffix$AGC_SUFFIX_UNAVAILABLE"
        }

        if (!hasPermission) {
          Log.i(TAG, "AGC skipped: RECORD_AUDIO permission denied")
          stopAgcLocked(resetController = true, reason = "permission_denied")
          return "$STATUS_DYNAMICS$suffix$AGC_SUFFIX_DENIED"
        }

        if (canKeepVisualizer) {
          // Episode/source switch on same session: preserve gainDb (no sudden jump),
          // clear stale RMS history, and enable gentle ramp recovery.
          agcController?.onSourceChange()
          return "$STATUS_DYNAMICS_AGC$suffix"
        }

        val started = tryStartAgcLocked(
          mode = mode,
          sessionId = safeSessionId,
          reuseController = isSameMode
        )
        if (started) {
          return "$STATUS_DYNAMICS_AGC$suffix"
        }

        // Reset inputGain if AGC failed to start so audio is not stuck ducked.
        resetDynamicsInputGainLocked()
        stopAgcLocked(resetController = true, reason = "start_failed")
        return "$STATUS_DYNAMICS$suffix$AGC_SUFFIX_UNAVAILABLE"
      }

      stopAgcLocked(resetController = true, reason = "dp_failed")
      Log.w(TAG, "DynamicsProcessing unavailable ($dpStatus) on session=$safeSessionId, falling back to LoudnessEnhancer (no MBC)")
      val leFallbackStatus = tryApplyLoudnessEnhancerLocked(params.loudnessGainMb, safeSessionId)
      if (leFallbackStatus == STATUS_LOUDNESS) {
        activeAudioSessionId = safeSessionId
        return "$STATUS_LOUDNESS$suffix$AGC_SUFFIX_UNAVAILABLE"
      }
      activeAudioSessionId = null
      val dpDetail = dpStatus.removePrefix("error:")
      val leDetail = leFallbackStatus.removePrefix("error:")
      return "error:dp=$dpDetail;le=$leDetail"
    }

    stopAgcLocked(resetController = true, reason = "sdk_below_28")
    val leStatus = tryApplyLoudnessEnhancerLocked(params.loudnessGainMb, safeSessionId)
    return if (leStatus == STATUS_LOUDNESS) {
      activeAudioSessionId = safeSessionId
      "$STATUS_LOUDNESS$suffix$AGC_SUFFIX_UNAVAILABLE"
    } else {
      activeAudioSessionId = null
      leStatus
    }
  }

  private fun hasRecordAudioPermission(): Boolean {
    return try {
      ContextCompat.checkSelfPermission(
        reactApplicationContext,
        Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED
    } catch (t: Throwable) {
      Log.w(TAG, "RECORD_AUDIO permission check failed", t)
      false
    }
  }

  private fun tryStartAgcLocked(
    mode: String,
    sessionId: Int,
    reuseController: Boolean
  ): Boolean {
    var visualizer: Visualizer? = null
    var thread: HandlerThread? = null
    return try {
      val range = Visualizer.getCaptureSizeRange()
      val minSize = if (range.isNotEmpty()) range[0] else 128
      val maxRangeSize = if (range.size > 1) range[1] else MAX_VISUALIZER_CAPTURE_SIZE
      val captureSize = maxRangeSize.coerceAtMost(MAX_VISUALIZER_CAPTURE_SIZE).coerceAtLeast(minSize)

      visualizer = Visualizer(sessionId)
      val sizeStatus = visualizer.setCaptureSize(captureSize)
      if (sizeStatus != Visualizer.SUCCESS) {
        Log.w(TAG, "Visualizer setCaptureSize($captureSize) returned $sizeStatus")
      }

      // SCALING_MODE_AS_PLAYED preserves absolute level for loudness measurement;
      // SCALING_MODE_NORMALIZED would rescale waveform to full range and destroy RMS. API 16+.
      try {
        val scaleStatus = visualizer.setScalingMode(Visualizer.SCALING_MODE_AS_PLAYED)
        if (scaleStatus != Visualizer.SUCCESS) {
          Log.w(TAG, "Visualizer setScalingMode returned $scaleStatus")
        }
      } catch (t: Throwable) {
        Log.w(TAG, "Visualizer setScalingMode unavailable, skipping", t)
      }

      val enableStatus = visualizer.setEnabled(true)
      if (enableStatus != Visualizer.SUCCESS) {
        safeDisableAndReleaseVisualizer(visualizer)
        Log.w(TAG, "Visualizer setEnabled(true) returned $enableStatus")
        return false
      }

      val actualCaptureSize = try {
        visualizer.captureSize.takeIf { it > 0 } ?: captureSize
      } catch (_: Throwable) {
        captureSize
      }

      val controller = if (reuseController && agcController != null && agcController?.mode == mode) {
        agcController!!.also { it.onSourceChange() }
      } else {
        AgcController(mode).also { agcController = it }
      }

      val nextGeneration = agcGeneration + 1L
      agcGeneration = nextGeneration
      agcVisualizer = visualizer
      agcSessionId = sessionId
      consecutiveWaveformErrors = 0
      agcRunning = true

      thread = HandlerThread(AGC_THREAD_NAME)
      thread.start()
      val handler = Handler(thread.looper)
      agcThread = thread
      agcHandler = handler

      val waveformBuffer = ByteArray(actualCaptureSize)
      val tickRunnable = object : Runnable {
        override fun run() {
          val shouldReschedule = runAgcTick(nextGeneration, waveformBuffer)
          if (shouldReschedule) {
            synchronized(lock) {
              if (agcRunning && agcGeneration == nextGeneration) {
                agcHandler?.postDelayed(this, AgcController.TICK_INTERVAL_MS)
              }
            }
          }
        }
      }
      handler.postDelayed(tickRunnable, AgcController.TICK_INTERVAL_MS)
      Log.i(
        TAG,
        "AGC started mode=$mode sessionId=$sessionId captureSize=$actualCaptureSize initialGainDb=${controller.gainDb}"
      )
      true
    } catch (t: Throwable) {
      safeDisableAndReleaseVisualizer(visualizer)
      try {
        thread?.quitSafely()
      } catch (_: Throwable) {
        // Ignore quit errors
      }
      agcVisualizer = null
      agcThread = null
      agcHandler = null
      agcSessionId = GLOBAL_AUDIO_SESSION_ID
      agcRunning = false
      Log.w(TAG, "AGC start failed on sessionId=$sessionId", t)
      false
    }
  }

  private fun runAgcTick(expectedGeneration: Long, waveformBuffer: ByteArray): Boolean {
    synchronized(lock) {
      if (!agcRunning || agcGeneration != expectedGeneration) {
        return false
      }
      val visualizer = agcVisualizer ?: return false
      val dp = dynamicsProcessing ?: return false
      val controller = agcController ?: return false

      return try {
        val rc = visualizer.getWaveForm(waveformBuffer)
        if (rc != Visualizer.SUCCESS) {
          consecutiveWaveformErrors += 1
          if (consecutiveWaveformErrors >= MAX_WAVEFORM_ERRORS) {
            Log.i(TAG, "AGC stopped after $consecutiveWaveformErrors consecutive getWaveForm errors (last=$rc)")
            resetDynamicsInputGainLocked()
            stopAgcLocked(resetController = true, reason = "waveform_errors")
            return false
          }
          return true
        }

        consecutiveWaveformErrors = 0
        val rmsDb = AgcController.computeWaveformRmsDb(waveformBuffer)
        val newGainDb = controller.tick(rmsDb)

        if (abs(newGainDb - lastAppliedGainDb) >= GAIN_APPLY_THRESHOLD_DB) {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val currentParams = activeParams
            if (currentParams != null) {
              dp.setLimiterAllChannelsTo(buildLimiter(currentParams, newGainDb.toFloat()))
            } else {
              dp.setInputGainAllChannelsTo(newGainDb.toFloat())
            }
          }
          lastAppliedGainDb = newGainDb
          if (abs(newGainDb - lastLoggedGainDb) >= GAIN_LOG_THRESHOLD_DB) {
            Log.d(
              TAG,
              String.format(
                Locale.US,
                "AGC postGainDb=%.2f smoothedRmsDb=%.2f rawRmsDb=%.2f",
                newGainDb,
                controller.smoothedRmsDb ?: 0.0,
                rmsDb
              )
            )
            lastLoggedGainDb = newGainDb
          }
        }
        true
      } catch (t: Throwable) {
        consecutiveWaveformErrors += 1
        Log.w(TAG, "AGC tick error ($consecutiveWaveformErrors/$MAX_WAVEFORM_ERRORS)", t)
        if (consecutiveWaveformErrors >= MAX_WAVEFORM_ERRORS) {
          resetDynamicsInputGainLocked()
          stopAgcLocked(resetController = true, reason = "tick_exceptions")
          false
        } else {
          true
        }
      }
    }
  }

  private fun resetDynamicsInputGainLocked() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      try {
        val dp = dynamicsProcessing
        val currentParams = activeParams
        if (dp != null && currentParams != null) {
          dp.setLimiterAllChannelsTo(buildLimiter(currentParams, 0.0f))
        }
        dp?.setInputGainAllChannelsTo(0.0f)
      } catch (t: Throwable) {
        Log.w(TAG, "Failed to reset DynamicsProcessing postGain", t)
      }
    }
    lastAppliedGainDb = 0.0
    lastLoggedGainDb = 0.0
  }

  private fun stopAgcLocked(resetController: Boolean, reason: String) {
    agcGeneration += 1L
    val wasActive = agcRunning || agcVisualizer != null || agcThread != null
    agcRunning = false

    val handler = agcHandler
    agcHandler = null
    if (handler != null) {
      try {
        handler.removeCallbacksAndMessages(null)
      } catch (_: Throwable) {
        // Ignore handler cleanup errors
      }
    }

    val thread = agcThread
    agcThread = null
    if (thread != null) {
      try {
        thread.quitSafely()
      } catch (_: Throwable) {
        // Ignore thread quit errors
      }
    }

    val visualizer = agcVisualizer
    agcVisualizer = null
    safeDisableAndReleaseVisualizer(visualizer)
    agcSessionId = GLOBAL_AUDIO_SESSION_ID
    consecutiveWaveformErrors = 0

    if (resetController) {
      agcController?.reset()
      agcController = null
      lastAppliedGainDb = 0.0
      lastLoggedGainDb = 0.0
    }

    if (wasActive) {
      Log.i(TAG, "AGC stopped reason=$reason reset=$resetController")
    }
  }

  private fun safeDisableAndReleaseVisualizer(visualizer: Visualizer?) {
    if (visualizer == null) return
    try {
      visualizer.setEnabled(false)
    } catch (_: Throwable) {
      // Ignore if already disabled/released
    }
    try {
      visualizer.release()
    } catch (_: Throwable) {
      // Ignore release failures
    }
  }

  private fun resolvePlayerAudioSessionId(): Int {
    if (UiThreadUtil.isOnUiThread()) {
      return findPlayerAudioSessionIdOnUiThread()
    }

    val result = AtomicInteger(GLOBAL_AUDIO_SESSION_ID)
    val latch = CountDownLatch(1)
    val posted = try {
      UiThreadUtil.runOnUiThread {
        try {
          result.set(findPlayerAudioSessionIdOnUiThread())
        } finally {
          latch.countDown()
        }
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Failed to post UI-thread audio session lookup", t)
      false
    }

    if (!posted) {
      return GLOBAL_AUDIO_SESSION_ID
    }

    try {
      val completed = latch.await(UI_THREAD_LOOKUP_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      if (!completed) {
        Log.w(TAG, "Timed out waiting for UI-thread audio session lookup; falling back to global mix")
      }
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      Log.w(TAG, "Interrupted waiting for UI-thread audio session lookup; falling back to global mix")
    }

    val sessionId = result.get()
    return if (sessionId > 0) sessionId else GLOBAL_AUDIO_SESSION_ID
  }

  private fun findPlayerAudioSessionIdOnUiThread(): Int {
    // Prefer active Media3 NativePlayer audio session when using the native engine.
    val nativeSessionId = try {
      com.oriontv.nativeplayer.NativePlayerController.activeAudioSessionId
    } catch (_: Throwable) {
      GLOBAL_AUDIO_SESSION_ID
    }
    if (nativeSessionId > 0) {
      return nativeSessionId
    }
    return try {
      val decorView = reactApplicationContext.currentActivity?.window?.decorView
        ?: return GLOBAL_AUDIO_SESSION_ID
      val stack = ArrayDeque<Pair<View, Int>>()
      stack.addLast(decorView to 0)
      var visited = 0
      var fallbackSessionId = GLOBAL_AUDIO_SESSION_ID

      while (stack.isNotEmpty() && visited < MAX_TRAVERSAL_NODES) {
        val (view, depth) = stack.pollLast() ?: break
        visited += 1

        if (view.javaClass.name == VIDEO_VIEW_CLASS_NAME) {
          val sessionId = readAudioSessionIdFromVideoView(view)
          if (sessionId > 0) {
            if (view.isShown) {
              return sessionId
            }
            if (fallbackSessionId == GLOBAL_AUDIO_SESSION_ID) {
              fallbackSessionId = sessionId
            }
          }
        }

        if (view is ViewGroup && depth < MAX_TRAVERSAL_DEPTH) {
          for (i in 0 until view.childCount) {
            val child = view.getChildAt(i) ?: continue
            stack.addLast(child to (depth + 1))
          }
        }
      }

      fallbackSessionId
    } catch (t: Throwable) {
      Log.w(TAG, "View tree traversal for VideoView audioSessionId failed", t)
      GLOBAL_AUDIO_SESSION_ID
    }
  }

  private fun readAudioSessionIdFromVideoView(videoView: View): Int {
    return try {
      val playerDataField = videoView.javaClass.getDeclaredField(PLAYER_DATA_FIELD_NAME)
      playerDataField.isAccessible = true
      val playerData = playerDataField.get(videoView) ?: return GLOBAL_AUDIO_SESSION_ID
      val getSessionMethod = playerData.javaClass.getMethod(GET_AUDIO_SESSION_ID_METHOD)
      val sessionId = getSessionMethod.invoke(playerData) as? Int ?: return GLOBAL_AUDIO_SESSION_ID
      if (sessionId > 0) sessionId else GLOBAL_AUDIO_SESSION_ID
    } catch (t: Throwable) {
      Log.w(TAG, "Reflection lookup of VideoView.mPlayerData.getAudioSessionId() failed", t)
      GLOBAL_AUDIO_SESSION_ID
    }
  }

  @RequiresApi(Build.VERSION_CODES.P)
  private fun buildLimiter(params: ModeParams, agcGainDb: Float): DynamicsProcessing.Limiter {
    return DynamicsProcessing.Limiter(
      true,
      true,
      LIMITER_LINK_GROUP,
      params.limiterAttackMs,
      params.limiterReleaseMs,
      params.limiterRatio,
      params.limiterThresholdDb,
      params.limiterPostGainDb + agcGainDb
    )
  }

  @RequiresApi(Build.VERSION_CODES.P)
  private fun tryApplyDynamicsProcessingLocked(
    params: ModeParams,
    sessionId: Int,
    initialInputGainDb: Float = params.inputGainDb
  ): String {
    var dp: DynamicsProcessing? = null
    return try {
      val mbc = DynamicsProcessing.Mbc(true, true, 1).apply {
        setBand(
          0,
          DynamicsProcessing.MbcBand(
            true,
            params.mbcCutoffHz,
            params.mbcAttackMs,
            params.mbcReleaseMs,
            params.mbcRatio,
            params.mbcThresholdDb,
            params.mbcKneeWidthDb,
            params.mbcNoiseGateThresholdDb,
            params.mbcExpanderRatio,
            params.mbcPreGainDb,
            params.mbcPostGainDb
          )
        )
      }

      val limiter = buildLimiter(params, initialInputGainDb)

      val config = DynamicsProcessing.Config.Builder(
        DynamicsProcessing.VARIANT_FAVOR_TIME_RESOLUTION,
        CHANNEL_COUNT,
        false,
        0,
        true,
        1,
        false,
        0,
        true
      )
        .setInputGainAllChannelsTo(params.inputGainDb)
        .setMbcAllChannelsTo(mbc)
        .setLimiterAllChannelsTo(limiter)
        .build()

      dp = DynamicsProcessing(EFFECT_PRIORITY, sessionId, config)
      val enableStatus = dp.setEnabled(true)
      if (enableStatus != AudioEffect.SUCCESS) {
        safeDisableAndRelease(dp)
        return "error:dp_enable_$enableStatus"
      }

      dynamicsProcessing = dp
      activeParams = params
      STATUS_DYNAMICS
    } catch (t: Throwable) {
      safeDisableAndRelease(dp)
      Log.w(TAG, "DynamicsProcessing setup failed", t)
      formatError(t)
    }
  }

  private fun tryApplyLoudnessEnhancerLocked(targetGainMb: Int, sessionId: Int): String {
    var le: LoudnessEnhancer? = null
    return try {
      le = LoudnessEnhancer(sessionId)
      le.setTargetGain(targetGainMb)
      val enableStatus = le.setEnabled(true)
      if (enableStatus != AudioEffect.SUCCESS) {
        safeDisableAndRelease(le)
        return "error:loudness_enable_$enableStatus"
      }
      loudnessEnhancer = le
      STATUS_LOUDNESS
    } catch (t: Throwable) {
      safeDisableAndRelease(le)
      Log.w(TAG, "LoudnessEnhancer setup failed", t)
      formatError(t)
    }
  }

  private fun releaseEffectsLocked() {
    safeDisableAndRelease(dynamicsProcessing)
    dynamicsProcessing = null
    activeParams = null
    safeDisableAndRelease(loudnessEnhancer)
    loudnessEnhancer = null
    activeAudioSessionId = null
  }

  private fun releaseInternal() {
    stopAgcLocked(resetController = true, reason = "release")
    releaseEffectsLocked()
    activeMode = null
  }

  private fun safeDisableAndRelease(effect: AudioEffect?) {
    if (effect == null) return
    try {
      effect.setEnabled(false)
    } catch (_: Throwable) {
      // Ignore if effect is already dead/uninitialized
    }
    try {
      effect.release()
    } catch (_: Throwable) {
      // Ignore release failures
    }
  }

  private fun formatError(t: Throwable): String {
    val detail = t.message?.takeIf { it.isNotBlank() } ?: t.javaClass.simpleName
    return "error:$detail"
  }

  companion object {
    const val MODULE_NAME = "AudioVolume"
    private const val TAG = "AudioVolumeModule"
    private const val FFZY_SELF_CHECK_URL = "https://vip.ffzy-online2.com/"
    private const val FFZY_SELF_CHECK_TIMEOUT_MS = 8000

    private const val GLOBAL_AUDIO_SESSION_ID = 0
    private const val EFFECT_PRIORITY = 0
    private const val CHANNEL_COUNT = 2
    private const val LIMITER_LINK_GROUP = 0

    private const val VIDEO_VIEW_CLASS_NAME = "expo.modules.av.video.VideoView"
    private const val PLAYER_DATA_FIELD_NAME = "mPlayerData"
    private const val GET_AUDIO_SESSION_ID_METHOD = "getAudioSessionId"
    private const val MAX_TRAVERSAL_NODES = 2000
    private const val MAX_TRAVERSAL_DEPTH = 40
    private const val UI_THREAD_LOOKUP_TIMEOUT_MS = 500L

    private const val MODE_OFF = "off"
    private const val MODE_STANDARD = "standard"
    private const val MODE_BALANCED = "balanced"
    private const val MODE_STRONG = "strong"

    private const val STATUS_DYNAMICS = "dynamics"
    private const val STATUS_DYNAMICS_AGC = "dynamics+agc"
    private const val STATUS_LOUDNESS = "loudness"
    private const val STATUS_STALE = "stale"
    private const val SESSION_SUFFIX_PLAYER = "@session"
    private const val SESSION_SUFFIX_GLOBAL = "@global"
    private const val AGC_SUFFIX_DENIED = "|agc-denied"
    private const val AGC_SUFFIX_UNAVAILABLE = "|agc-unavailable"

    private const val AGC_THREAD_NAME = "AudioVolumeAgc"
    private const val MAX_VISUALIZER_CAPTURE_SIZE = 1024
    private const val MAX_WAVEFORM_ERRORS = 20
    private const val GAIN_APPLY_THRESHOLD_DB = 0.05
    private const val GAIN_LOG_THRESHOLD_DB = 3.0

    private val STANDARD_PARAMS = ModeParams(
      inputGainDb = 0.0f,
      mbcThresholdDb = -38.0f,
      mbcRatio = 12.0f,
      mbcAttackMs = 3.0f,
      mbcReleaseMs = 400.0f,
      mbcKneeWidthDb = 10.0f,
      mbcPreGainDb = 0.0f,
      mbcPostGainDb = 23.0f,
      mbcCutoffHz = 20000.0f,
      mbcNoiseGateThresholdDb = -90.0f,
      mbcExpanderRatio = 1.0f,
      limiterThresholdDb = -3.5f,
      limiterRatio = 20.0f,
      limiterAttackMs = 1.0f,
      limiterReleaseMs = 100.0f,
      limiterPostGainDb = 0.0f,
      loudnessGainMb = 800
    )

    private val BALANCED_PARAMS = ModeParams(
      inputGainDb = 0.0f,
      mbcThresholdDb = -42.0f,
      mbcRatio = 18.0f,
      mbcAttackMs = 2.0f,
      mbcReleaseMs = 600.0f,
      mbcKneeWidthDb = 12.0f,
      mbcPreGainDb = 0.0f,
      mbcPostGainDb = 27.0f,
      mbcCutoffHz = 20000.0f,
      mbcNoiseGateThresholdDb = -90.0f,
      mbcExpanderRatio = 1.0f,
      limiterThresholdDb = -4.0f,
      limiterRatio = 20.0f,
      limiterAttackMs = 1.0f,
      limiterReleaseMs = 120.0f,
      limiterPostGainDb = 0.0f,
      loudnessGainMb = 600
    )

    private val STRONG_PARAMS = ModeParams(
      inputGainDb = 0.0f,
      mbcThresholdDb = -40.0f,
      mbcRatio = 16.0f,
      mbcAttackMs = 3.0f,
      mbcReleaseMs = 500.0f,
      mbcKneeWidthDb = 10.0f,
      mbcPreGainDb = 0.0f,
      mbcPostGainDb = 29.0f,
      mbcCutoffHz = 20000.0f,
      mbcNoiseGateThresholdDb = -90.0f,
      mbcExpanderRatio = 1.0f,
      limiterThresholdDb = -3.5f,
      limiterRatio = 20.0f,
      limiterAttackMs = 1.0f,
      limiterReleaseMs = 100.0f,
      limiterPostGainDb = 0.0f,
      loudnessGainMb = 1200
    )
  }
}
