package sh.jive.passkeyprovider

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Which passkeys Jive offers for a request, as the system's sheet then lists them. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class PasskeyRequestsTest {
  private val npm = RequestCaller.Browser("https://www.npmjs.com")
  private val owned = listOf(CachedOrganization("acme", "https://acme.example"), CachedOrganization("beta", "https://beta.example"))
  private val cached = listOf(
    passkey("acme", "npmjs.com", "npm-acme"),
    passkey("beta", "npmjs.com", "npm-beta"),
    passkey("acme", "github.com", "github-acme"),
    passkey("not-owned", "npmjs.com", "npm-other"),
  )

  private fun offered(requestJson: String, caller: RequestCaller? = npm): List<String> =
    readSignInRequest(requestJson, caller)?.let { request -> passkeysFor(request, cached, owned).map { it.credentialId } }.orEmpty()

  private fun request(allowCredentials: String): String =
    """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","allowCredentials":$allowCredentials}"""

  @Test
  fun `a site that lists credentials Jive doesn't have is offered nothing`() {
    assertEquals(emptyList<String>(), offered(request("""[{"type":"public-key","id":"somebody-elses"}]""")))
  }

  @Test
  fun `a site that lists one of them is offered exactly that one`() {
    assertEquals(listOf("npm-beta"), offered(request("""[{"type":"public-key","id":"somebody-elses"},{"type":"public-key","id":"npm-beta"}]""")))
    assertEquals(listOf("npm-acme"), offered(request("""[{"type":"public-key","id":"npm-acme=="}]""")))
  }

  @Test
  fun `a site that lists none is offered every passkey it has in an owned organization`() {
    val all = listOf("npm-acme", "npm-beta")
    assertEquals(all, offered(request("[]")))
    assertEquals(all, offered(request("null")))
    assertEquals(all, offered("""{"challenge":"Y2hhbGxlbmdl","rpId":"NPMJS.com"}"""))
  }

  @Test
  fun `a list with nothing usable accepts nothing`() {
    assertEquals(emptyList<String>(), offered(request("""[{"type":"public-key"}]""")))
    assertEquals(emptyList<String>(), offered(request("""["npm-acme"]""")))
  }

  @Test
  fun `another site, a parent or a subdomain is offered nothing`() {
    for (site in listOf("example.com", "www.npmjs.com", "com")) {
      assertEquals(site, emptyList<String>(), offered("""{"challenge":"Y2hhbGxlbmdl","rpId":"$site"}"""))
    }
  }

  @Test
  fun `a request that can't be read is offered nothing`() {
    for (text in listOf("", "[]", "{}", """{"rpId":""}""", """{"rpId":"npmjs.com","allowCredentials":"npm-acme"}""")) {
      assertEquals(text, emptyList<String>(), offered(text, caller = null))
    }
  }

  @Test
  fun `a request that leaves its site out is for the host of the website that asks`() {
    val unnamed = """{"challenge":"Y2hhbGxlbmdl"}"""
    val app = RequestCaller.App(origin = "android:apk-key-hash:abc", packageName = "com.example")
    assertEquals(listOf("github-acme"), offered(unnamed, RequestCaller.Browser("https://github.com")))
    assertEquals(emptyList<String>(), offered(unnamed, app))
    assertEquals(emptyList<String>(), offered(unnamed, caller = null))

    val website = RequestCaller.Browser("https://login.example.com:8443")
    assertEquals("login.example.com", readSiteOfCreation("""{"rp":{"name":"Example"}}""", website))
    assertEquals("login.example.com", readSiteOfCreation("{}", website))
    assertEquals("example.com", readSiteOfCreation("""{"rp":{"id":"Example.com"}}""", website))
    assertNull(readSiteOfCreation("""{"rp":{"name":"Example"}}""", app))
    assertNull(readSiteOfCreation("not a request", website))
  }
}

internal fun passkey(organization: String, rpId: String, credentialId: String) = CachedPasskey(
  organization = organization,
  displayName = "Jive ($organization)",
  rpId = rpId,
  credentialId = credentialId,
  publicKeySpki = "",
  userHandle = "",
  recordIdentifier = "$organization:$credentialId",
)
