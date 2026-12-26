package com.oriontv.nativeplayer

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.SurfaceView
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.oriontv.network.CompositeTrustManager
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.Handshake
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.InetSocketAddress
import java.net.Proxy
import java.security.cert.CertPathValidatorException
import java.util.Collections
import java.util.IdentityHashMap
import java.util.Locale
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLHandshakeException

/**
 * Coordinates the single active Media3 ExoPlayer instance for NativePlayerModule
 * and NativePlayerViewManager (Old Architecture compatible).
 *
 * All ExoPlayer calls are marshaled strictly onto the Android main Looper.
 *
 * Batch 2A (v32):
 * - Optional OkHttpDataSource wired to CompositeTrustManager (controlled by USE_OKHTTP_DATASOURCE).
 * - Uses OkHttp default HostnameVerifier; never trusts arbitrary certificates.
 * - Exposes activeAudioSessionId for AudioVolumeModule / AGC (since v31).
 */
@OptIn(UnstableApi::class)
class NativePlayerController(
  private val reactContext: ReactApplicationContext
) : LifecycleEventListener {

  private val mainHandler = Handler(Looper.getMainLooper())
  private var player: ExoPlayer? = null
  private var attachedViewRef: WeakReference<NativePlayerView>? = null
  private var viewGeneration: Long = 0L
  private var currentUrl: String? = null
  private var currentHost: String = ""
  private var hasBeenReady: Boolean = false
  private var hasEmittedEnded: Boolean = false
  private var hasError: Boolean = false
  private var statusTickerActive: Boolean = false
  private var isReleasedOrDestroyed: Boolean = false
  private var lastEmittedAudioSessionId: Int = 0

  private val statusTickerRunnable = object : Runnable {
    override fun run() {
      if (!statusTickerActive || player == null) return
      emitStatusEvent()
      mainHandler.postDelayed(this, STATUS_UPDATE_INTERVAL_MS)
    }
  }

  private val playerListener = object : Player.Listener {
    override fun onPlaybackStateChanged(playbackState: Int) {
      if (playbackState == Player.STATE_READY) {
        hasBeenReady = true
        hasEmittedEnded = false
        hasError = false
      }
      if (playbackState == Player.STATE_ENDED) {
        stopStatusTicker()
        emitStatusEvent()
        if (!hasEmittedEnded) {
          hasEmittedEnded = true
          emitEvent(EVENT_ENDED, Arguments.createMap())
        }
        return
      }
      if (playbackState == Player.STATE_IDLE) {
        stopStatusTicker()
      }
      emitStatusEvent()
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
      if (isPlaying) {
        hasError = false
        hasEmittedEnded = false
      }
      emitStatusEvent()
    }

    override fun onIsLoadingChanged(isLoading: Boolean) {
      emitStatusEvent()
    }

    override fun onVideoSizeChanged(videoSize: VideoSize) {
      val view = attachedViewRef?.get() ?: return
      view.setVideoSize(
        videoSize.width,
        videoSize.height,
        videoSize.pixelWidthHeightRatio
      )
    }

    override fun onAudioSessionIdChanged(audioSessionId: Int) {
      syncAudioSessionId(audioSessionId, emit = true)
    }

    override fun onPlayerError(error: PlaybackException) {
      hasError = true
      stopStatusTicker()
      val code = if (isTlsTrustError(error)) CODE_SSL_TRUST_ANCHOR else error.errorCodeName
      val sanitizedMessage = buildSanitizedErrorMessage(error)
      val host = currentHost
      Log.w(TAG, "Playback error code=$code host=$host msg=$sanitizedMessage")

      val payload = Arguments.createMap().apply {
        putString("code", code)
        putString("message", sanitizedMessage)
        putString("host", host)
      }
      emitEvent(EVENT_ERROR, payload)
      emitStatusEvent()
    }
  }

  init {
    reactContext.addLifecycleEventListener(this)
  }

  fun attachView(view: NativePlayerView) {
    runOnMain {
      val previous = attachedViewRef?.get()
      if (previous !== view) {
        previous?.surfaceView?.let { oldSurface ->
          player?.clearVideoSurfaceView(oldSurface)
        }
        attachedViewRef = WeakReference(view)
        viewGeneration += 1L
      }
      player?.let { exo ->
        bindSurfaceView(exo, view.surfaceView)
      }
    }
  }

  fun detachView(view: NativePlayerView) {
    runOnMain {
      val current = attachedViewRef?.get()
      if (current === view) {
        player?.clearVideoSurfaceView(view.surfaceView)
        attachedViewRef = null
      }
    }
  }

  fun releaseForView(view: NativePlayerView) {
    runOnMain {
      val current = attachedViewRef?.get()
      // Guard: a delayed onDropViewInstance from an older screen must not kill a newer screen's player
      if (current !== null && current !== view) {
        return@runOnMain
      }
      if (current === view) {
        player?.clearVideoSurfaceView(view.surfaceView)
        attachedViewRef = null
      }
      releaseInternal()
    }
  }

  fun load(url: String, options: ReadableMap?, promise: Promise) {
    runOnMain {
      val trimmedUrl = url.trim()
      if (trimmedUrl.isEmpty()) {
        promise.reject("INVALID_URL", "URL must not be empty")
        return@runOnMain
      }

      try {
        val startPositionMs = if (options != null && options.hasKey("startPositionMs") && !options.isNull("startPositionMs")) {
          options.getDouble("startPositionMs").toLong().coerceAtLeast(0L)
        } else {
          0L
        }
        val rate = if (options != null && options.hasKey("rate") && !options.isNull("rate")) {
          options.getDouble("rate").toFloat().coerceIn(0.25f, 4.0f)
        } else {
          1.0f
        }
        val autoplay = if (options != null && options.hasKey("autoplay") && !options.isNull("autoplay")) {
          options.getBoolean("autoplay")
        } else {
          true
        }
        val headers = extractHeaders(options)

        currentUrl = trimmedUrl
        currentHost = extractHostSafe(trimmedUrl)
        hasBeenReady = false
        hasEmittedEnded = false
        hasError = false
        isReleasedOrDestroyed = false

        val exo = ensurePlayer()
        attachedViewRef?.get()?.surfaceView?.let { surface ->
          bindSurfaceView(exo, surface)
        }

        val httpFactory: HttpDataSource.Factory = if (USE_OKHTTP_DATASOURCE) {
          val okHttpFactory = OkHttpDataSource.Factory(getOrCreateOkHttpClient(reactContext))
          if (headers.isNotEmpty()) {
            okHttpFactory.setDefaultRequestProperties(headers)
          }
          okHttpFactory
        } else {
          val defaultHttpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(DEFAULT_TIMEOUT_MS)
            .setReadTimeoutMs(DEFAULT_TIMEOUT_MS)
          if (headers.isNotEmpty()) {
            defaultHttpFactory.setDefaultRequestProperties(headers)
          }
          defaultHttpFactory
        }
        val dataSourceFactory = DefaultDataSource.Factory(reactContext, httpFactory)

        val uri = Uri.parse(trimmedUrl)
        val isHls = isHlsUrl(trimmedUrl)
        val mediaItemBuilder = MediaItem.Builder().setUri(uri)
        if (isHls) {
          mediaItemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
        }
        val mediaItem = mediaItemBuilder.build()

        val mediaSource = if (isHls) {
          HlsMediaSource.Factory(dataSourceFactory).createMediaSource(mediaItem)
        } else {
          DefaultMediaSourceFactory(dataSourceFactory).createMediaSource(mediaItem)
        }

        exo.setSeekParameters(SeekParameters.EXACT)
        exo.setPlaybackSpeed(rate)
        exo.setMediaSource(mediaSource, if (startPositionMs > 0L) startPositionMs else C.TIME_UNSET)
        exo.playWhenReady = autoplay
        exo.prepare()
        syncAudioSessionId(exo.audioSessionId, emit = true)

        startStatusTicker()
        emitStatusEvent()
        promise.resolve(null)
      } catch (t: Throwable) {
        hasError = true
        val code = if (isTlsTrustError(t)) CODE_SSL_TRUST_ANCHOR else "LOAD_EXCEPTION"
        val message = sanitizeErrorText(t.message ?: t.javaClass.simpleName)
        val payload = Arguments.createMap().apply {
          putString("code", code)
          putString("message", message)
          putString("host", currentHost)
        }
        emitEvent(EVENT_ERROR, payload)
        promise.reject("LOAD_FAILED", message, t)
      }
    }
  }

  fun play(promise: Promise) {
    runOnMain {
      val exo = player
      if (exo == null) {
        promise.resolve(false)
        return@runOnMain
      }
      exo.playWhenReady = true
      exo.play()
      emitStatusEvent()
      promise.resolve(true)
    }
  }

  fun pause(promise: Promise) {
    runOnMain {
      val exo = player
      if (exo == null) {
        promise.resolve(false)
        return@runOnMain
      }
      exo.playWhenReady = false
      exo.pause()
      emitStatusEvent()
      promise.resolve(true)
    }
  }

  fun seekTo(positionMs: Double, promise: Promise) {
    runOnMain {
      val exo = player
      if (exo == null) {
        promise.resolve(false)
        return@runOnMain
      }
      val safePos = if (positionMs.isFinite() && positionMs >= 0.0) {
        positionMs.toLong()
      } else {
        0L
      }
      val dur = exo.duration
      val clampedPos = if (dur != C.TIME_UNSET && dur > 0L) {
        safePos.coerceIn(0L, dur)
      } else {
        safePos
      }
      exo.setSeekParameters(SeekParameters.EXACT)
      exo.seekTo(clampedPos)
      hasEmittedEnded = false
      emitStatusEvent()
      promise.resolve(true)
    }
  }

  fun setRate(rate: Double, promise: Promise) {
    runOnMain {
      val exo = player
      if (exo == null) {
        promise.resolve(false)
        return@runOnMain
      }
      val safeRate = if (rate.isFinite()) rate.toFloat().coerceIn(0.25f, 4.0f) else 1.0f
      exo.setPlaybackSpeed(safeRate)
      emitStatusEvent()
      promise.resolve(true)
    }
  }

  fun getStatus(promise: Promise) {
    runOnMain {
      promise.resolve(buildStatusMap())
    }
  }

  fun release(promise: Promise) {
    runOnMain {
      releaseInternal()
      promise.resolve(null)
    }
  }

  override fun onHostResume() {
    // No automatic resume; JS controls playback state.
  }

  override fun onHostPause() {
    // Pause is managed by JS AppState listener so system permission dialogs do not kill playback.
  }

  override fun onHostDestroy() {
    runOnMain {
      isReleasedOrDestroyed = true
      attachedViewRef = null
      releaseInternal()
      reactContext.removeLifecycleEventListener(this)
    }
  }

  private fun ensurePlayer(): ExoPlayer {
    player?.let { return it }

    val audioAttributes = AudioAttributes.Builder()
      .setUsage(C.USAGE_MEDIA)
      .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
      .build()

    val exo = ExoPlayer.Builder(reactContext)
      .setAudioAttributes(audioAttributes, true)
      .build()
    exo.setSeekParameters(SeekParameters.EXACT)
    exo.addListener(playerListener)
    player = exo
    syncAudioSessionId(exo.audioSessionId, emit = false)
    return exo
  }

  private fun syncAudioSessionId(rawSessionId: Int, emit: Boolean) {
    val normalized = if (rawSessionId > 0) rawSessionId else 0
    val prevActive = activeAudioSessionId
    activeAudioSessionId = normalized
    if (normalized == 0) {
      lastEmittedAudioSessionId = 0
      return
    }
    if (emit && (normalized != lastEmittedAudioSessionId || normalized != prevActive)) {
      lastEmittedAudioSessionId = normalized
      val payload = Arguments.createMap().apply {
        putInt("audioSessionId", normalized)
      }
      emitEvent(EVENT_AUDIO_SESSION, payload)
    }
  }

  private fun bindSurfaceView(exo: ExoPlayer, surfaceView: SurfaceView) {
    try {
      exo.setVideoSurfaceView(surfaceView)
    } catch (t: Throwable) {
      Log.w(TAG, "Failed to bind SurfaceView: ${t.message}")
    }
  }

  private fun releaseInternal() {
    stopStatusTicker()
    val exo = player
    player = null
    activeAudioSessionId = 0
    lastEmittedAudioSessionId = 0
    currentUrl = null
    currentHost = ""
    hasBeenReady = false
    hasEmittedEnded = false
    hasError = false
    if (exo != null) {
      try {
        exo.removeListener(playerListener)
        exo.stop()
        exo.clearVideoSurface()
        exo.release()
      } catch (t: Throwable) {
        Log.w(TAG, "Error releasing ExoPlayer: ${t.message}")
      }
    }
  }

  private fun startStatusTicker() {
    if (statusTickerActive) return
    statusTickerActive = true
    mainHandler.removeCallbacks(statusTickerRunnable)
    mainHandler.postDelayed(statusTickerRunnable, STATUS_UPDATE_INTERVAL_MS)
  }

  private fun stopStatusTicker() {
    statusTickerActive = false
    mainHandler.removeCallbacks(statusTickerRunnable)
  }

  private fun buildStatusMap(): WritableMap {
    val exo = player
    return Arguments.createMap().apply {
      if (exo == null) {
        putString("state", if (hasError) "error" else "idle")
        putDouble("positionMs", 0.0)
        putDouble("durationMs", -1.0)
        putBoolean("isBuffering", false)
        putBoolean("isPlaying", false)
        return@apply
      }

      val playbackState = exo.playbackState
      val isPlaying = exo.isPlaying
      val isBuffering = playbackState == Player.STATE_BUFFERING
      val stateStr = when {
        hasError -> "error"
        playbackState == Player.STATE_IDLE -> "idle"
        playbackState == Player.STATE_BUFFERING -> if (hasBeenReady) "buffering" else "loading"
        playbackState == Player.STATE_READY -> {
          if (isPlaying) "playing"
          else if (exo.playWhenReady) "ready"
          else "paused"
        }
        playbackState == Player.STATE_ENDED -> "ended"
        else -> "idle"
      }

      val posMs = exo.currentPosition.coerceAtLeast(0L).toDouble()
      val rawDur = exo.duration
      val durMs = if (rawDur != C.TIME_UNSET && rawDur > 0L) rawDur.toDouble() else -1.0

      putString("state", stateStr)
      putDouble("positionMs", posMs)
      putDouble("durationMs", durMs)
      putBoolean("isBuffering", isBuffering)
      putBoolean("isPlaying", isPlaying)
    }
  }

  private fun emitStatusEvent() {
    emitEvent(EVENT_STATUS, buildStatusMap())
  }

  private fun emitEvent(eventName: String, params: WritableMap) {
    if (isReleasedOrDestroyed || !reactContext.hasActiveReactInstance()) {
      return
    }
    try {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(eventName, params)
    } catch (t: Throwable) {
      Log.w(TAG, "Failed to emit $eventName: ${t.message}")
    }
  }

  private fun runOnMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block()
    } else {
      mainHandler.post(block)
    }
  }

  private fun extractHeaders(options: ReadableMap?): Map<String, String> {
    if (options == null || !options.hasKey("headers") || options.isNull("headers")) {
      return emptyMap()
    }
    val headersMap = options.getMap("headers") ?: return emptyMap()
    val result = mutableMapOf<String, String>()
    val iter = headersMap.keySetIterator()
    while (iter.hasNextKey()) {
      val key = iter.nextKey()
      if (key.isNullOrBlank()) continue
      if (!headersMap.isNull(key)) {
        val value = try {
          headersMap.getString(key)
        } catch (_: Throwable) {
          null
        }
        if (value != null) {
          result[key] = value
        }
      }
    }
    return result
  }

  private fun buildSanitizedErrorMessage(error: PlaybackException): String {
    val parts = mutableListOf<String>()
    error.errorCodeName.takeIf { it.isNotBlank() }?.let { parts.add(it) }

    val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
    var cursor: Throwable? = error
    var depth = 0
    while (cursor != null && depth < MAX_ERROR_CAUSE_DEPTH && seen.add(cursor)) {
      if (cursor is HttpDataSource.InvalidResponseCodeException) {
        val httpTag = "HTTP response code ${cursor.responseCode}"
        if (parts.none { it.contains(httpTag) }) {
          parts.add(httpTag)
        }
      }
      val className = cursor.javaClass.simpleName
      val msg = cursor.message?.trim().orEmpty()
      val candidate = when {
        className.isNotBlank() && msg.isNotBlank() && !msg.startsWith(className) -> "$className: $msg"
        msg.isNotBlank() -> msg
        else -> ""
      }
      if (candidate.isNotBlank() && parts.none { it.contains(candidate) }) {
        parts.add(candidate)
      }
      cursor = cursor.cause
      depth += 1
    }

    return sanitizeErrorText(parts.joinToString("; "))
  }

  private fun sanitizeErrorText(raw: String): String {
    if (raw.isBlank()) return "Unknown playback error"
    var sanitized = URL_REGEX.replace(raw) { matchResult ->
      val host = extractHostSafe(matchResult.value)
      if (host.isNotBlank()) "[host:$host]" else "[url]"
    }
    sanitized = SENSITIVE_PARAM_REGEX.replace(sanitized) { m ->
      "${m.groupValues[1]}${m.groupValues[2]}=[redacted]"
    }
    sanitized = sanitized.replace(Regex("\\s+"), " ").trim()
    return if (sanitized.length > MAX_ERROR_MESSAGE_LENGTH) {
      sanitized.substring(0, MAX_ERROR_MESSAGE_LENGTH)
    } else {
      sanitized
    }
  }

  private fun isHlsUrl(rawUrl: String): Boolean {
    val base = rawUrl.substringBefore('?').substringBefore('#').lowercase(Locale.US)
    return base.endsWith(".m3u8") || base.contains(".m3u8/")
  }

  private fun extractHostSafe(rawUrl: String?): String {
    if (rawUrl.isNullOrBlank()) return ""
    return try {
      val parsed = Uri.parse(rawUrl.trim())
      val host = parsed.host
      if (!host.isNullOrBlank()) {
        host
      } else {
        val authority = parsed.authority.orEmpty()
        authority.substringAfterLast('@').substringBefore(':').trim()
      }
    } catch (_: Throwable) {
      ""
    }
  }

  companion object {
    private const val TAG = "OrionNativePlayer"
    // Single switch to revert Media3 HTTP stack back to DefaultHttpDataSource without UI changes.
    private const val USE_OKHTTP_DATASOURCE = true
    private const val CODE_SSL_TRUST_ANCHOR = "SSL_TRUST_ANCHOR"
    @Volatile var activeAudioSessionId: Int = 0
    @Volatile private var sharedOkHttpClient: OkHttpClient? = null
    const val EVENT_STATUS = "OrionNativePlayerStatus"
    const val EVENT_ERROR = "OrionNativePlayerError"
    const val EVENT_ENDED = "OrionNativePlayerEnded"
    const val EVENT_AUDIO_SESSION = "OrionNativePlayerAudioSession"
    private const val STATUS_UPDATE_INTERVAL_MS = 500L
    private const val DEFAULT_TIMEOUT_MS = 15_000
    private const val MAX_ERROR_CAUSE_DEPTH = 8
    private const val MAX_ERROR_MESSAGE_LENGTH = 300
    private val URL_REGEX = Regex("https?://[^\\s\"'<>)]+", RegexOption.IGNORE_CASE)
    private val SENSITIVE_PARAM_REGEX = Regex(
      "(^|[?&\\s,;('\"])(token|access_token|sign|sig|signature|auth|auth_key|key|secret|password|exp|expire|expires|cookie|sid)=([^&\\s\"'<>),;]+)",
      RegexOption.IGNORE_CASE
    )

    private fun getOrCreateOkHttpClient(context: ReactApplicationContext): OkHttpClient {
      sharedOkHttpClient?.let { return it }
      return synchronized(this) {
        sharedOkHttpClient ?: run {
          val trustManager = CompositeTrustManager.getOrCreate(context)
          val sslSocketFactory = CompositeTrustManager.createSslSocketFactory(trustManager)
          CompositeTrustManager.recordNativeOkHttpInit()
          // Uses OkHttp's default HostnameVerifier; never trusts arbitrary certificates.
          OkHttpClient.Builder()
            .connectTimeout(DEFAULT_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(DEFAULT_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .sslSocketFactory(sslSocketFactory, trustManager)
            .eventListenerFactory {
              object : EventListener() {
                override fun secureConnectStart(call: Call) {
                  CompositeTrustManager.recordNativeTlsStart()
                }

                override fun secureConnectEnd(call: Call, handshake: Handshake?) {
                  CompositeTrustManager.recordNativeTlsOk()
                }

                override fun connectFailed(
                  call: Call,
                  inetSocketAddress: InetSocketAddress,
                  proxy: Proxy,
                  protocol: Protocol?,
                  ioe: IOException
                ) {
                  if (isTlsTrustError(ioe)) {
                    CompositeTrustManager.recordNativeTlsFail()
                  }
                }
              }
            }
            .build()
            .also { sharedOkHttpClient = it }
        }
      }
    }

    private fun isTlsTrustError(error: Throwable): Boolean {
      val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
      var cursor: Throwable? = error
      var depth = 0
      while (cursor != null && depth < MAX_ERROR_CAUSE_DEPTH && seen.add(cursor)) {
        if (cursor is SSLHandshakeException || cursor is CertPathValidatorException) {
          return true
        }
        val className = cursor.javaClass.name
        if (
          className.contains("SSLHandshakeException") ||
          className.contains("CertPathValidatorException")
        ) {
          return true
        }
        cursor = cursor.cause
        depth += 1
      }
      return false
    }
  }
}
