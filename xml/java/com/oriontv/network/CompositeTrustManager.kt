package com.oriontv.network

import android.content.Context
import android.net.http.X509TrustManagerExtensions
import android.util.Log
import com.oriontv.R
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

/**
 * Composite X509TrustManager that combines the Android system trust store with
 * bundled root CAs (Certum Trusted Network, Certum Trusted Root, ISRG Root X1).
 *
 * - checkServerTrusted tries the system trust manager first, falls back to the
 *   custom KeyStore trust manager on CertificateException, and rethrows the
 *   original system exception if both reject the chain.
 * - Covers 2-arg, Socket, SSLEngine, and X509TrustManagerExtensions 3-arg
 *   (host String) entry points with invocation counters and failure telemetry.
 * - getAcceptedIssuers returns the merged array so OkHttp's certificate chain
 *   cleaner recognizes both system and bundled trust anchors.
 * - Never trusts arbitrary certificates and never disables hostname verification.
 */
class CompositeTrustManager(
  private val systemTrustManager: X509TrustManager,
  private val customTrustManager: X509TrustManager?
) : X509ExtendedTrustManager() {

  private val mergedAcceptedIssuers: Array<X509Certificate> = run {
    val combined = LinkedHashSet<X509Certificate>()
    systemTrustManager.acceptedIssuers?.let { combined.addAll(it) }
    customTrustManager?.acceptedIssuers?.let { combined.addAll(it) }
    combined.toTypedArray()
  }

  private val systemExtensions: X509TrustManagerExtensions? = try {
    X509TrustManagerExtensions(systemTrustManager)
  } catch (_: Throwable) {
    null
  }

  private val customExtensions: X509TrustManagerExtensions? = customTrustManager?.let { tm ->
    try {
      X509TrustManagerExtensions(tm)
    } catch (_: Throwable) {
      null
    }
  }

  @Throws(CertificateException::class)
  override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) {
    systemTrustManager.checkClientTrusted(chain, authType)
  }

  @Throws(CertificateException::class)
  override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
    checkServerTrustedInternal(chain, authType, null, "2arg")
  }

  override fun getAcceptedIssuers(): Array<X509Certificate> {
    return mergedAcceptedIssuers.clone()
  }

  // Host-aware overloads invoked by OkHttp/Conscrypt/X509TrustManagerExtensions.
  @Throws(CertificateException::class)
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) {
    val host = (socket?.remoteSocketAddress as? InetSocketAddress)?.hostString
      ?: (socket as? SSLSocket)?.handshakeSession?.peerHost
    checkServerTrustedInternal(chain, authType, host, "socket")
  }

  @Throws(CertificateException::class)
  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) {
    checkServerTrustedInternal(chain, authType, engine?.peerHost, "engine")
  }

  /**
   * Conscrypt/OkHttp X509TrustManagerExtensions entry point (reflected by JVM signature
   * `(X509Certificate[], String, String) -> List<X509Certificate>`).
   */
  @Throws(CertificateException::class)
  fun checkServerTrusted(
    chain: Array<X509Certificate>?,
    authType: String?,
    host: String?
  ): List<X509Certificate> {
    val certs = toX509Array(chain)
    recordCall(host, "extStr")
    val safeAuthType = authType ?: ""
    val safeHost = host ?: ""
    val sysExt = systemExtensions
    if (certs == null || safeAuthType.isEmpty() || safeHost.isEmpty() || sysExt == null) {
      checkServerTrustedInternal(certs, authType, host, "extStr-fallback", countCall = false)
      return certs?.toList() ?: emptyList()
    }
    return try {
      val cleaned = sysExt.checkServerTrusted(certs, safeAuthType, safeHost)
      lastSuccessPath = "system"
      cleaned
    } catch (systemException: CertificateException) {
      systemFailCount.incrementAndGet()
      val customExt = customExtensions
      if (customExt == null) {
        val customTm = customTrustManager ?: run {
          bothFailCount.incrementAndGet()
          recordFailure(host, systemException, null)
          throw systemException
        }
        try {
          customTm.checkServerTrusted(certs, authType)
          customOkCount.incrementAndGet()
          lastSuccessPath = "custom"
          certs.toList()
        } catch (customException: CertificateException) {
          bothFailCount.incrementAndGet()
          recordFailure(host, systemException, customException)
          throw systemException
        }
      } else {
        try {
          val cleaned = customExt.checkServerTrusted(certs, safeAuthType, safeHost)
          customOkCount.incrementAndGet()
          lastSuccessPath = "custom"
          cleaned
        } catch (customException: CertificateException) {
          bothFailCount.incrementAndGet()
          recordFailure(host, systemException, customException)
          throw systemException
        }
      }
    }
  }

  @Throws(CertificateException::class)
  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) {
    systemTrustManager.checkClientTrusted(toX509Array(chain), authType)
  }

  @Throws(CertificateException::class)
  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) {
    systemTrustManager.checkClientTrusted(toX509Array(chain), authType)
  }

  private fun toX509Array(chain: Array<out X509Certificate>?): Array<X509Certificate>? {
    return chain?.let { arr -> Array(arr.size) { i -> arr[i] } }
  }

  private fun recordCall(host: String?, source: String) {
    totalCalls.incrementAndGet()
    when (source) {
      "2arg" -> calls2Arg.incrementAndGet()
      "socket" -> callsSocket.incrementAndGet()
      "engine" -> callsEngine.incrementAndGet()
      "extStr" -> callsExtStr.incrementAndGet()
    }
    if (!host.isNullOrBlank()) {
      lastHost = host
    }
    lastSource = source
  }

  @Throws(CertificateException::class)
  private fun checkServerTrustedInternal(
    chain: Array<out X509Certificate>?,
    authType: String?,
    host: String?,
    source: String,
    countCall: Boolean = true
  ) {
    if (countCall) {
      recordCall(host, source)
    }
    val certs = toX509Array(chain)
    try {
      systemTrustManager.checkServerTrusted(certs, authType)
      lastSuccessPath = "system"
    } catch (systemException: CertificateException) {
      systemFailCount.incrementAndGet()
      val custom = customTrustManager ?: run {
        bothFailCount.incrementAndGet()
        recordFailure(host, systemException, null)
        throw systemException
      }
      try {
        custom.checkServerTrusted(certs, authType)
        customOkCount.incrementAndGet()
        lastSuccessPath = "custom"
      } catch (customException: CertificateException) {
        bothFailCount.incrementAndGet()
        recordFailure(host, systemException, customException)
        throw systemException
      }
    }
  }

  private fun recordFailure(
    host: String?,
    systemException: CertificateException,
    customException: CertificateException?
  ) {
    lastFailureHost = host
    lastFailureType = formatShortError(systemException)
    lastCustomError = customException?.let { formatShortError(it) }
    Log.w(
      TAG,
      "checkServerTrusted failed host=$host sys=${systemException.javaClass.simpleName} custom=${customException?.javaClass?.simpleName ?: "none"}"
    )
  }

  companion object {
    private const val TAG = "CompositeTrustManager"

    @Volatile
    private var instance: CompositeTrustManager? = null
    @Volatile var customRootsLoaded: Int = 0
    @Volatile var loadError: String? = null
    @Volatile var lastFailureHost: String? = null
    @Volatile var lastFailureType: String? = null
    @Volatile var lastCustomError: String? = null
    @Volatile var lastHost: String? = null
    @Volatile var lastSource: String? = null
    @Volatile var lastSuccessPath: String? = null

    private val totalCalls = AtomicInteger(0)
    private val calls2Arg = AtomicInteger(0)
    private val callsSocket = AtomicInteger(0)
    private val callsEngine = AtomicInteger(0)
    private val callsExtStr = AtomicInteger(0)
    private val systemFailCount = AtomicInteger(0)
    private val customOkCount = AtomicInteger(0)
    private val bothFailCount = AtomicInteger(0)
    private val nativeOkHttpInitCount = AtomicInteger(0)
    private val nativeTlsStartCount = AtomicInteger(0)
    private val nativeTlsOkCount = AtomicInteger(0)
    private val nativeTlsFailCount = AtomicInteger(0)

    @JvmStatic
    fun recordNativeOkHttpInit() {
      nativeOkHttpInitCount.incrementAndGet()
    }

    @JvmStatic
    fun recordNativeTlsStart() {
      nativeTlsStartCount.incrementAndGet()
    }

    @JvmStatic
    fun recordNativeTlsOk() {
      nativeTlsOkCount.incrementAndGet()
    }

    @JvmStatic
    fun recordNativeTlsFail() {
      nativeTlsFailCount.incrementAndGet()
    }

    private fun formatShortError(t: Throwable): String {
      val msg = (t.message ?: "").replace('\n', ' ').replace('\r', ' ').take(120)
      return if (msg.isNotEmpty()) "${t.javaClass.simpleName}: $msg" else t.javaClass.simpleName
    }

    @JvmStatic
    fun getDiagnostics(): String {
      val inst = instance
      val issuers = try { inst?.getAcceptedIssuers()?.size ?: 0 } catch (_: Throwable) { 0 }
      return "enabled=${inst != null};customRoots=$customRootsLoaded;acceptedIssuers=$issuers;" +
        "calls=${totalCalls.get()}(2a=${calls2Arg.get()},s=${callsSocket.get()},e=${callsEngine.get()},x=${callsExtStr.get()});" +
        "lastHost=${lastHost ?: "none"};lastSrc=${lastSource ?: "none"};" +
        "sysFail=${systemFailCount.get()};customOk=${customOkCount.get()};bothFail=${bothFailCount.get()};" +
        "nativeTls=${nativeTlsStartCount.get()}(ok=${nativeTlsOkCount.get()},fail=${nativeTlsFailCount.get()},init=${nativeOkHttpInitCount.get()});" +
        "lastOk=${lastSuccessPath ?: "none"};" +
        "loadError=${loadError ?: "none"};lastFailureHost=${lastFailureHost ?: "none"};" +
        "lastFailure=${lastFailureType ?: "none"};lastCustomErr=${lastCustomError ?: "none"}"
    }

    @JvmStatic
    fun getOrCreate(context: Context): CompositeTrustManager {
      val existing = instance
      if (existing != null) {
        return existing
      }
      return synchronized(this) {
        instance ?: create(context.applicationContext).also { instance = it }
      }
    }

    @JvmStatic
    fun createSslSocketFactory(trustManager: X509TrustManager): SSLSocketFactory {
      val sslContext = SSLContext.getInstance("TLS")
      sslContext.init(null, arrayOf<TrustManager>(trustManager), null)
      return sslContext.socketFactory
    }

    private fun create(appContext: Context): CompositeTrustManager {
      val systemTm = loadTrustManager(null)
        ?: throw IllegalStateException("System default X509TrustManager not found")
      val customTm = loadCustomTrustManager(appContext)
      return CompositeTrustManager(systemTm, customTm)
    }

    private fun loadCustomTrustManager(context: Context): X509TrustManager? {
      return try {
        val certFactory = CertificateFactory.getInstance("X.509")
        val keyStore = KeyStore.getInstance(KeyStore.getDefaultType())
        keyStore.load(null, null)

        val rawCertResources = listOf(
          "certum_trusted_network_ca" to R.raw.certum_trusted_network_ca,
          "certum_trusted_root_ca" to R.raw.certum_trusted_root_ca,
          "isrg_root_x1" to R.raw.isrg_root_x1,
        )

        var certCount = 0
        for ((name, resId) in rawCertResources) {
          context.resources.openRawResource(resId).use { input ->
            val certs = certFactory.generateCertificates(input)
            var index = 0
            for (cert in certs) {
              keyStore.setCertificateEntry("${name}_${index}", cert)
              index += 1
              certCount += 1
            }
          }
        }

        customRootsLoaded = certCount
        if (certCount == 0) {
          loadError = "no custom CA certificates in res/raw"
          Log.w(TAG, "No custom CA certificates loaded from res/raw")
          null
        } else {
          loadTrustManager(keyStore)
        }
      } catch (t: Throwable) {
        loadError = t.javaClass.simpleName + ": " + (t.message ?: "")
        Log.e(TAG, "Failed to load custom trust anchors; falling back to system store only", t)
        null
      }
    }

    private fun loadTrustManager(keyStore: KeyStore?): X509TrustManager? {
      val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
      tmf.init(keyStore)
      return tmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
    }
  }
}
