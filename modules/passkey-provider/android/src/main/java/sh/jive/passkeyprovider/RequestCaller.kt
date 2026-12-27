package sh.jive.passkeyprovider

import androidx.credentials.provider.CallingAppInfo
import java.net.URI

/** Who asks for a passkey, as far as Android vouches for it. */
internal sealed interface RequestCaller {
  /** What the signed client data names as the one who asked. */
  val origin: String

  /** One of [TRUSTED_BROWSERS], which says itself which website it asks for. */
  data class Browser(override val origin: String) : RequestCaller

  /** Any other app, named by its signing certificate and never by a website. */
  data class App(override val origin: String, val packageName: String) : RequestCaller
}

/**
 * The caller, or null when it must be refused. Any app may hold the permission to name an origin
 * (`CREDENTIAL_MANAGER_SET_ORIGIN` is a normal one), so an origin counts only from a trusted browser: for anyone else
 * `getOrigin` throws, and the request is answered with nothing.
 */
internal fun identifyCaller(info: CallingAppInfo): RequestCaller? {
  if (info.isOriginPopulated()) {
    val origin = runCatching { info.getOrigin(TRUSTED_BROWSERS) }.getOrNull()?.trimEnd('/').orEmpty()
    return if (origin.isEmpty()) null else RequestCaller.Browser(origin)
  }
  val signingInfo = info.signingInfo
  val signatures = if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners else signingInfo.signingCertificateHistory
  val certificate = signatures?.firstOrNull()?.toByteArray() ?: return null
  return RequestCaller.App(origin = JiveWebAuthn.androidApkKeyHashOrigin(certificate), packageName = info.packageName)
}

/** The host of the website that asks, or null for an app that isn't a browser. */
internal fun websiteHostOf(caller: RequestCaller?): String? = when (caller) {
  is RequestCaller.Browser -> runCatching { URI(caller.origin).host }.getOrNull()?.lowercase()
  is RequestCaller.App, null -> null
}

/**
 * The browsers whose word for a website's origin is taken, by the certificate each is signed with. The fingerprints are
 * the vendors': Google's published list (https://www.gstatic.com/gpm-passkeys-privileged-apps/apps.json), which
 * Mozilla's, Brave's and Vivaldi's own release files and Microsoft's, DuckDuckGo's and Opera's own asset links agree
 * with. Samsung's asset links name the same certificate for its other apps.
 */
internal const val TRUSTED_BROWSERS = """
{
  "apps": [
    { "type": "android", "info": { "package_name": "com.android.chrome", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "F0:FD:6C:5B:41:0F:25:CB:25:C3:B5:33:46:C8:97:2F:AE:30:F8:EE:74:11:DF:91:04:80:AD:6B:2D:60:DB:83" }
    ] } },
    { "type": "android", "info": { "package_name": "com.chrome.beta", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "DA:63:3D:34:B6:9E:63:AE:21:03:B4:9D:53:CE:05:2F:C5:F7:F3:C5:3A:AB:94:FD:C2:A2:08:BD:FD:14:24:9C" },
      { "build": "release", "cert_fingerprint_sha256": "3D:7A:12:23:01:9A:A3:9D:9E:A0:E3:43:6A:B7:C0:89:6B:FB:4F:B6:79:F4:DE:5F:E7:C2:3F:32:6C:8F:99:4A" }
    ] } },
    { "type": "android", "info": { "package_name": "org.mozilla.firefox", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "A7:8B:62:A5:16:5B:44:94:B2:FE:AD:9E:76:A2:80:D2:2D:93:7F:EE:62:51:AE:CE:59:94:46:B2:EA:31:9B:04" }
    ] } },
    { "type": "android", "info": { "package_name": "com.brave.browser", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "9C:2D:B7:05:13:51:5F:DB:FB:BC:58:5B:3E:DF:3D:71:23:D4:DC:67:C9:4F:FD:30:63:61:C1:D7:9B:BF:18:AC" }
    ] } },
    { "type": "android", "info": { "package_name": "com.microsoft.emmx", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "01:E1:99:97:10:A8:2C:27:49:B4:D5:0C:44:5D:C8:5D:67:0B:61:36:08:9D:0A:76:6A:73:82:7C:82:A1:EA:C9" }
    ] } },
    { "type": "android", "info": { "package_name": "com.sec.android.app.sbrowser", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "34:DF:0E:7A:9F:1C:F1:89:2E:45:C0:56:B4:97:3C:D8:1C:CF:14:8A:40:50:D1:1A:EA:4A:C5:A6:5F:90:0A:42" }
    ] } },
    { "type": "android", "info": { "package_name": "com.duckduckgo.mobile.android", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "BB:7B:B3:1C:57:3C:46:A1:DA:7F:C5:C5:28:A6:AC:F4:32:10:84:56:FE:EC:50:81:0C:7F:33:69:4E:B3:D2:D4" }
    ] } },
    { "type": "android", "info": { "package_name": "com.opera.browser", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "5D:6A:FB:F8:7F:65:2A:F0:46:47:AD:A0:DF:63:4C:F2:23:70:90:0B:16:4B:09:D5:0B:D2:3A:A2:CB:52:85:B8" }
    ] } },
    { "type": "android", "info": { "package_name": "com.vivaldi.browser", "signatures": [
      { "build": "release", "cert_fingerprint_sha256": "E8:A7:85:44:65:5B:A8:C0:98:17:F7:32:76:8F:56:89:B1:66:2E:C4:B2:BC:5A:0B:C0:EC:13:8D:33:CA:3D:1E" }
    ] } }
  ]
}
"""
