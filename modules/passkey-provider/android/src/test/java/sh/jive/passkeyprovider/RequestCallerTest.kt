package sh.jive.passkeyprovider

import android.app.KeyguardManager
import android.content.Context
import android.content.pm.Signature
import android.content.pm.SigningInfo
import androidx.credentials.provider.CallingAppInfo
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadow.api.Shadow

/** Whose word Jive takes for the website a request comes from. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class RequestCallerTest {
  private val firefox = JiveWebAuthn.base64UrlDecode(FIREFOX_CERTIFICATE)
  private val another = "any other certificate".toByteArray()

  private fun caller(packageName: String, certificate: ByteArray, origin: String?): RequestCaller? {
    val signingInfo = Shadow.newInstanceOf(SigningInfo::class.java)
    shadowOf(signingInfo).setSignatures(arrayOf(Signature(certificate)))
    return identifyCaller(CallingAppInfo(packageName, signingInfo, origin))
  }

  @Test
  fun `Firefox as Mozilla signs it is believed about the website`() {
    assertEquals(RequestCaller.Browser("https://www.npmjs.com"), caller("org.mozilla.firefox", firefox, "https://www.npmjs.com/"))
  }

  @Test
  fun `any other app that names a website is refused`() {
    assertNull(caller("com.example.app", another, "https://www.npmjs.com"))
    assertNull(caller("com.example.app", firefox, "https://www.npmjs.com"))
    assertNull(caller("org.mozilla.firefox", another, "https://www.npmjs.com"))
    assertNull(caller("org.mozilla.firefox", firefox, ""))
  }

  @Test
  fun `an app that names no website is known by its certificate`() {
    val origin = "android:apk-key-hash:" + JiveWebAuthn.base64UrlEncode(JiveWebAuthn.sha256(another))
    assertEquals(RequestCaller.App(origin = origin, packageName = "com.example.app"), caller("com.example.app", another, null))
  }

  @Test
  fun `only a browser's hash is signed, since it hides which website it is for`() {
    val server = FakePasskeyServer()
    val ceremony = PasskeyCeremony(sessionToken = "session", serverUrl = "https://jive.example", server = server)
    val forged = """{"type":"webauthn.get","challenge":"Y2hhbGxlbmdl","origin":"https://www.npmjs.com"}""".toByteArray()
    val app = RequestCaller.App(origin = "android:apk-key-hash:abc", packageName = "com.example.app")
    val response = responseOf(
      ceremony.signIn(
        organization = CachedOrganization("acme", "https://acme.example"),
        passkey = passkey("acme", "npmjs.com", server.credentialId),
        requestJson = """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com"}""",
        clientDataHash = JiveWebAuthn.sha256(forged),
        caller = app,
        isUserVerified = true,
      ),
    )
    assertFalse(server.verifies(response, forged))
    val written = bytes(response, "clientDataJSON")
    assertTrue(server.verifies(response, written))
    assertEquals(app.origin, JSONObject(String(written)).getString("origin"))
    assertEquals(app.packageName, JSONObject(String(written)).getString("androidPackageName"))
  }

  @Test
  @Config(shadows = [RecordedBiometricPrompt::class, FakeConvexClient::class, FakePasskeyStore::class])
  fun `nobody is prompted for an app that names a website`() {
    val keyguard = RuntimeEnvironment.getApplication().getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    shadowOf(keyguard).setIsDeviceSecure(true)
    FakePhone.reset()
    val pretender = android.service.credentials.CallingAppInfo("com.example.app", FakePhone.signedBy(another), "https://www.npmjs.com")
    val person = """"user":{"id":"cGVyc29u","name":"person","displayName":"Person"}"""
    val requests = listOf(
      FakePhone.intentToSignIn("""{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com"}""", pretender),
      FakePhone.intentToCreate("""{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com","name":"npm"},$person}""", pretender),
    )
    for (intent in requests) {
      val answer = answerOf(Robolectric.buildActivity(JivePasskeyActivity::class.java, intent).setup().get())
      assertTrue((answer as Answer.Error).type.endsWith("TYPE_SECURITY_ERROR"))
    }
    assertEquals(emptyList<OpenedPrompt>(), FakePhone.prompts)
    assertEquals(emptyList<String>(), FakePhone.server.calls)
  }

  /** The vendors' own published values, read 2026-12-26 from the places `TRUSTED_BROWSERS` names. */
  @Test
  fun `every trusted browser has its vendor's fingerprint`() {
    val published = mapOf(
      "com.android.chrome" to setOf("F0FD6C5B410F25CB25C3B53346C8972FAE30F8EE7411DF910480AD6B2D60DB83"),
      "com.chrome.beta" to setOf(
        "DA633D34B69E63AE2103B49D53CE052FC5F7F3C53AAB94FDC2A208BDFD14249C",
        "3D7A1223019AA39D9EA0E3436AB7C0896BFB4FB679F4DE5FE7C23F326C8F994A",
      ),
      "org.mozilla.firefox" to setOf("A78B62A5165B4494B2FEAD9E76A280D22D937FEE6251AECE599446B2EA319B04"),
      "com.brave.browser" to setOf("9C2DB70513515FDBFBBC585B3EDF3D7123D4DC67C94FFD306361C1D79BBF18AC"),
      "com.microsoft.emmx" to setOf("01E1999710A82C2749B4D50C445DC85D670B6136089D0A766A73827C82A1EAC9"),
      "com.sec.android.app.sbrowser" to setOf("34DF0E7A9F1CF1892E45C056B4973CD81CCF148A4050D11AEA4AC5A65F900A42"),
      "com.duckduckgo.mobile.android" to setOf("BB7BB31C573C46A1DA7FC5C528A6ACF432108456FEEC50810C7F33694EB3D2D4"),
      "com.opera.browser" to setOf("5D6AFBF87F652AF04647ADA0DF634CF22370900B164B09D50BD23AA2CB5285B8"),
      "com.vivaldi.browser" to setOf("E8A78544655BA8C09817F732768F5689B1662EC4B2BC5A0BC0EC138D33CA3D1E"),
    )
    val apps = JSONObject(TRUSTED_BROWSERS).getJSONArray("apps")
    val trusted = (0 until apps.length()).map { apps.getJSONObject(it).getJSONObject("info") }.associate { info ->
      val signatures = info.getJSONArray("signatures")
      info.getString("package_name") to (0 until signatures.length()).map { signatures.getJSONObject(it).getString("cert_fingerprint_sha256").replace(":", "") }.toSet()
    }
    assertEquals(published, trusted)
  }
}

/** The certificate inside Mozilla's own release files (archive.mozilla.org/pub/fenix/releases). */
private const val FIREFOX_CERTIFICATE = "MIIDpjCCAo6gAwIBAgIETHL9iDANBgkqhkiG9w0BAQUFADCBlDELMAkGA1UEBhMCVVMxEzARBgNVBAgTCkNhbGlmb3JuaWExFjAUBgNVBAcTDU1vdW50YWluIFZpZXcxHDAaBgNVBAoTE01vemlsbGEgQ29ycG9yYXRpb24xHDAaBgNVBAsTE1JlbGVhc2UgRW5naW5lZXJpbmcxHDAaBgNVBAMTE1JlbGVhc2UgRW5naW5lZXJpbmcwHhcNMTAwODIzMjMwMDI0WhcNMzgwMTA4MjMwMDI0WjCBlDELMAkGA1UEBhMCVVMxEzARBgNVBAgTCkNhbGlmb3JuaWExFjAUBgNVBAcTDU1vdW50YWluIFZpZXcxHDAaBgNVBAoTE01vemlsbGEgQ29ycG9yYXRpb24xHDAaBgNVBAsTE1JlbGVhc2UgRW5naW5lZXJpbmcxHDAaBgNVBAMTE1JlbGVhc2UgRW5naW5lZXJpbmcwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQC0Fg+zJOrAO9n3yiGglHadaBHV6d4qIxS4byebfeBbCGRl7C3aHbICO8GzP3PpLFLtGFu5X8tdLYFmf252Jm523oNrPpKNlN2WdbtuwFH8N4r/roUVjk/61O0nyfPvyPp2Qf8I5DtMVt7RdtmBy4PPhwAtD+VasAdT+PJVtS8EudMBc/wsm5gLbqJNGuYuD+DnPmklkeT01XAXOZKdkcaHTMuTK9Uzuj9FWGojBr0556oC+pDAJxpQ+jvej+Tdgg/oFDoYeVcXNJz8MunO7L0BMjx8hvMTKxQDQb/G3CbAVZEnFpUQsBgc+oG1SR3XydwN4/KrBrjc3XMxaSg5+GVlAgMBAAEwDQYJKoZIhvcNAQEFBQADggEBAHoGsXufXknP6G/HvZFVuedV0vdwgCw8nXC94ye7VPXX5B6LsaRm2sMOmTPySbqfBiQHlNVq+bNq+wHiJy9X0U6coWJzOw3Yujc/tGVCjFz+FDdvCOWNZcgvGPbCYlVRn1JEw8NMn1UuH8tS9xvMYhgPU+gCciGvcWvlrcVbk5R4clwSy2iLrWFxaND4A1E6bBC+FHJQ7XtdLTdWkTXoHOyji7p73LX5qAK65nQNha4KTD+yfaeMxbjC+uTY82GJSscCNr3LPq35829G7khmL5vk4i7aSeG02x6RGrly2JJSmPFugxNE2ogQWanA+84inv6ucZdA6XXX8NxpHMygqc4="
