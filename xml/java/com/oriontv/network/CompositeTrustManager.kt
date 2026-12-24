package com.oriontv.network

import android.content.Context
import android.util.Log
import com.oriontv.R
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * Composite X509TrustManager that combines the Android system trust store with
 * bundled root CAs (Certum Trusted Network, Certum Trusted Root, ISRG Root X1).
 *
 * - checkServerTrusted tries the system trust manager first, falls back to the
 *   custom KeyStore trust manager on CertificateException, and rethrows the
 *   original system exception if both reject the chain.
 * - getAcceptedIssuers returns the merged array so OkHttp's certificate chain
 *   cleaner recognizes both system and bundled trust anchors.
 * - Never trusts arbitrary certificates and never disables hostname verification.
 */
class CompositeTrustManager(
  private val systemTrustManager: X509TrustManager,
  private val customTrustManager: X509TrustManager?
) : X509TrustManager {

  private val mergedAcceptedIssuers: Array<X509Certificate> = run {
    val combined = LinkedHashSet<X509Certificate>()
    systemTrustManager.acceptedIssuers?.let { combined.addAll(it) }
    customTrustManager?.acceptedIssuers?.let { combined.addAll(it) }
    combined.toTypedArray()
  }

  @Throws(CertificateException::class)
  override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) {
    systemTrustManager.checkClientTrusted(chain, authType)
  }

  @Throws(CertificateException::class)
  override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
    try {
      systemTrustManager.checkServerTrusted(chain, authType)
    } catch (systemException: CertificateException) {
      val custom = customTrustManager ?: throw systemException
      try {
        custom.checkServerTrusted(chain, authType)
      } catch (_: CertificateException) {
        throw systemException
      }
    }
  }

  override fun getAcceptedIssuers(): Array<X509Certificate> {
    return mergedAcceptedIssuers.clone()
  }

  companion object {
    private const val TAG = "CompositeTrustManager"

    @Volatile
    private var instance: CompositeTrustManager? = null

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

        if (certCount == 0) {
          Log.w(TAG, "No custom CA certificates loaded from res/raw")
          null
        } else {
          loadTrustManager(keyStore)
        }
      } catch (t: Throwable) {
        Log.w(TAG, "Failed to load custom trust anchors; falling back to system store only", t)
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
