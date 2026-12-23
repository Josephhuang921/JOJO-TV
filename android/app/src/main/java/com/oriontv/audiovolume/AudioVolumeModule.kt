package com.oriontv.audiovolume

import android.media.audiofx.AudioEffect
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.LoudnessEnhancer
import android.os.Build
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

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
 * Status suffixes:
 * - `@session`: attached to player's real audio session ID (> 0)
 * - `@global`: fallback attached to global output mix (session 0)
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
  private var dynamicsProcessing: DynamicsProcessing? = null
  private var loudnessEnhancer: LoudnessEnhancer? = null
  private var activeAudioSessionId: Int? = null

  override fun getName(): String = MODULE_NAME

  @ReactMethod
  fun applyMode(mode: String?, promise: Promise) {
    try {
      val normalized = mode?.trim()?.lowercase(Locale.US)
      val targetParams = when (normalized) {
        MODE_OFF -> {
          synchronized(lock) {
            releaseInternal()
          }
          promise.resolve("off")
          return
        }
        MODE_STANDARD -> STANDARD_PARAMS
        MODE_STRONG -> STRONG_PARAMS
        else -> {
          synchronized(lock) {
            releaseInternal()
          }
          promise.resolve("error:invalid_mode")
          return
        }
      }

      // Resolve player audio session ID outside `lock` to avoid lock-order deadlock with UI thread.
      val targetSessionId = resolvePlayerAudioSessionId()
      val status = synchronized(lock) {
        releaseInternal()
        applyActiveParamsLocked(targetParams, targetSessionId)
      }
      Log.i(TAG, "applyMode mode=$normalized sessionId=$targetSessionId status=$status")
      promise.resolve(status)
    } catch (t: Throwable) {
      Log.w(TAG, "applyMode failed for mode=$mode", t)
      promise.resolve(formatError(t))
    }
  }

  @ReactMethod
  fun release(promise: Promise) {
    try {
      synchronized(lock) {
        releaseInternal()
      }
      promise.resolve("off")
    } catch (t: Throwable) {
      Log.w(TAG, "release failed", t)
      promise.resolve(formatError(t))
    }
  }

  override fun invalidate() {
    synchronized(lock) {
      releaseInternal()
    }
    super.invalidate()
  }

  @Suppress("OVERRIDE_DEPRECATION")
  override fun onCatalystInstanceDestroy() {
    synchronized(lock) {
      releaseInternal()
    }
    super.onCatalystInstanceDestroy()
  }

  private fun applyActiveParamsLocked(params: ModeParams, sessionId: Int): String {
    val safeSessionId = if (sessionId > 0) sessionId else GLOBAL_AUDIO_SESSION_ID
    val suffix = if (safeSessionId > 0) SESSION_SUFFIX_PLAYER else SESSION_SUFFIX_GLOBAL

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val dpStatus = tryApplyDynamicsProcessingLocked(params, safeSessionId)
      if (dpStatus == STATUS_DYNAMICS) {
        activeAudioSessionId = safeSessionId
        return "$STATUS_DYNAMICS$suffix"
      }

      Log.w(TAG, "DynamicsProcessing unavailable ($dpStatus) on session=$safeSessionId, falling back to LoudnessEnhancer (no MBC)")
      val leFallbackStatus = tryApplyLoudnessEnhancerLocked(params.loudnessGainMb, safeSessionId)
      if (leFallbackStatus == STATUS_LOUDNESS) {
        activeAudioSessionId = safeSessionId
        return "$STATUS_LOUDNESS$suffix"
      }
      activeAudioSessionId = null
      val dpDetail = dpStatus.removePrefix("error:")
      val leDetail = leFallbackStatus.removePrefix("error:")
      return "error:dp=$dpDetail;le=$leDetail"
    }

    val leStatus = tryApplyLoudnessEnhancerLocked(params.loudnessGainMb, safeSessionId)
    return if (leStatus == STATUS_LOUDNESS) {
      activeAudioSessionId = safeSessionId
      "$STATUS_LOUDNESS$suffix"
    } else {
      activeAudioSessionId = null
      leStatus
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
  private fun tryApplyDynamicsProcessingLocked(params: ModeParams, sessionId: Int): String {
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

      val limiter = DynamicsProcessing.Limiter(
        true,
        true,
        LIMITER_LINK_GROUP,
        params.limiterAttackMs,
        params.limiterReleaseMs,
        params.limiterRatio,
        params.limiterThresholdDb,
        params.limiterPostGainDb
      )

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

  private fun releaseInternal() {
    safeDisableAndRelease(dynamicsProcessing)
    dynamicsProcessing = null
    safeDisableAndRelease(loudnessEnhancer)
    loudnessEnhancer = null
    activeAudioSessionId = null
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
    private const val MODE_STRONG = "strong"

    private const val STATUS_DYNAMICS = "dynamics"
    private const val STATUS_LOUDNESS = "loudness"
    private const val SESSION_SUFFIX_PLAYER = "@session"
    private const val SESSION_SUFFIX_GLOBAL = "@global"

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
