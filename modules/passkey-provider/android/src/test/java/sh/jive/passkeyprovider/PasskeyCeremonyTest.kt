package sh.jive.passkeyprovider

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Making a passkey and signing in with it as each caller asks, checked as the website checks the answer. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class PasskeyCeremonyTest {
  private val server = FakePasskeyServer()
  private val ceremony = PasskeyCeremony(orgMasterKey = TEST_ORG_MASTER_KEY, server = server)
  private val acme = CachedOrganization("acme", "https://acme.example")
  private val saved = passkey("acme", "npmjs.com", server.credentialId)
  private val npm = RequestCaller.Browser("https://www.npmjs.com")
  private val signInRequest = """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","allowCredentials":[{"type":"public-key","id":"${server.credentialId}"}]}"""

  @Test
  fun `both ceremonies use the JavaScript organization session vector`() {
    val expected = "jive_org_XEmyoEzpgAojbDI2BtW1bmtaVHPMuHRtZhVXKREp4uk"
    ceremony.create(acme, """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com"}}""", npm, isUserVerified = true)
    ceremony.signIn(acme, saved, signInRequest, null, npm, isUserVerified = true)
    assertEquals(listOf(expected, expected), server.receivedTokens)
  }

  @Test
  fun `a browser that gives its own client data hash gets that hash signed`() {
    // Chrome and Firefox both write the client data themselves and send only its hash.
    val clientData = """{"type":"webauthn.get","challenge":"Y2hhbGxlbmdl","origin":"https://www.npmjs.com"}""".toByteArray()
    val response = responseOf(ceremony.signIn(acme, saved, signInRequest, JiveWebAuthn.sha256(clientData), npm, isUserVerified = true))
    assertTrue(server.verifies(response, clientData))
    assertArrayEquals(JiveWebAuthn.sha256("npmjs.com".toByteArray()), bytes(response, "authenticatorData").copyOf(32))
  }

  @Test
  fun `a browser that gives none gets client data naming its website`() {
    val response = responseOf(ceremony.signIn(acme, saved, signInRequest, null, npm, isUserVerified = true))
    val clientData = bytes(response, "clientDataJSON")
    assertTrue(server.verifies(response, clientData))
    val written = JSONObject(String(clientData))
    assertEquals("https://www.npmjs.com", written.getString("origin"))
    assertEquals("webauthn.get", written.getString("type"))
    assertEquals("Y2hhbGxlbmdl", written.getString("challenge"))
  }

  @Test
  fun `a passkey the site doesn't list is never signed with, nor one of another site or organization`() {
    val unlisted = """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","allowCredentials":[{"type":"public-key","id":"other"}]}"""
    val refused = listOf(
      Triple(acme, saved, unlisted),
      Triple(acme, passkey("acme", "github.com", server.credentialId), signInRequest),
      Triple(CachedOrganization("beta", "https://beta.example"), saved, signInRequest),
    )
    for ((organization, passkey, request) in refused) {
      assertThrows(PasskeyRefusedException::class.java) { ceremony.signIn(organization, passkey, request, null, npm, isUserVerified = true) }
    }
    assertEquals(emptyList<String>(), server.calls)
  }

  @Test
  fun `a new passkey is made for the named site, or for the asking website's host when none is named`() {
    val named = """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com","name":"npm"}}"""
    val unnamed = """{"challenge":"Y2hhbGxlbmdl","rp":{"name":"npm"}}"""
    for ((request, site) in listOf(named to "npmjs.com", unnamed to "www.npmjs.com")) {
      server.calls.clear()
      val created = ceremony.create(acme, request, npm, isUserVerified = true)
      assertEquals(listOf("create $site https://www.npmjs.com Y2hhbGxlbmdl"), server.calls)
      assertEquals(site, created.passkey.rpId)
      assertEquals("acme:${server.credentialId}", created.passkey.recordIdentifier)
      val response = responseOf(created.responseJson)
      assertEquals("https://www.npmjs.com", JSONObject(String(bytes(response, "clientDataJSON"))).getString("origin"))
      assertArrayEquals(JiveWebAuthn.sha256(site.toByteArray()), bytes(response, "authenticatorData").copyOf(32))
    }
  }

  @Test
  fun `an app that names no site makes nothing and signs nothing`() {
    val app = RequestCaller.App(origin = "android:apk-key-hash:abc", packageName = "com.example")
    assertThrows(PasskeyRefusedException::class.java) { ceremony.create(acme, """{"challenge":"Y2hhbGxlbmdl","rp":{}}""", app, isUserVerified = true) }
    assertThrows(PasskeyRefusedException::class.java) { ceremony.signIn(acme, saved, """{"challenge":"Y2hhbGxlbmdl"}""", null, app, isUserVerified = true) }
    assertEquals(emptyList<String>(), server.calls)
  }

  @Test
  fun `the answer says the person was verified only when they were`() {
    val creation = """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com"}}"""
    for ((isUserVerified, signInFlags, creationFlags) in listOf(Triple(true, 0x05, 0x45), Triple(false, 0x01, 0x41))) {
      val signedIn = responseOf(ceremony.signIn(acme, saved, signInRequest, null, npm, isUserVerified))
      assertEquals(signInFlags, bytes(signedIn, "authenticatorData")[32].toInt())
      assertTrue(server.verifies(signedIn, bytes(signedIn, "clientDataJSON")))
      val created = responseOf(ceremony.create(acme, creation, npm, isUserVerified).responseJson)
      assertEquals(creationFlags, bytes(created, "authenticatorData")[32].toInt())
    }
  }

  @Test
  fun `a website that requires verification gets nothing without it`() {
    val signIn = """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","userVerification":"required"}"""
    val creation = """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com"},"authenticatorSelection":{"userVerification":"required"}}"""
    assertThrows(PasskeyRefusedException::class.java) { ceremony.signIn(acme, saved, signIn, null, npm, isUserVerified = false) }
    assertThrows(PasskeyRefusedException::class.java) { ceremony.create(acme, creation, npm, isUserVerified = false) }
    assertEquals(emptyList<String>(), server.calls)
  }
}
