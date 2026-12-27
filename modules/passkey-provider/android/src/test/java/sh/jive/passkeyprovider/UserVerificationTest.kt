package sh.jive.passkeyprovider

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What Jive does about `userVerification`, and how it reads it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class UserVerificationTest {
  @Test
  fun `a phone with a screen lock prompts unless the website discourages it`() {
    assertEquals(VerificationStep.PROMPT, verificationStepFor(UserVerification.REQUIRED, hasScreenLock = true))
    assertEquals(VerificationStep.PROMPT, verificationStepFor(UserVerification.PREFERRED, hasScreenLock = true))
    assertEquals(VerificationStep.GO_ON_UNVERIFIED, verificationStepFor(UserVerification.DISCOURAGED, hasScreenLock = true))
  }

  @Test
  fun `a phone without one refuses a website that requires it and goes on unverified for any other`() {
    assertEquals(VerificationStep.REFUSE, verificationStepFor(UserVerification.REQUIRED, hasScreenLock = false))
    assertEquals(VerificationStep.GO_ON_UNVERIFIED, verificationStepFor(UserVerification.PREFERRED, hasScreenLock = false))
    assertEquals(VerificationStep.GO_ON_UNVERIFIED, verificationStepFor(UserVerification.DISCOURAGED, hasScreenLock = false))
  }

  @Test
  fun `signing in reads it from the request, creating from authenticatorSelection`() {
    val values = mapOf("required" to UserVerification.REQUIRED, "preferred" to UserVerification.PREFERRED, "discouraged" to UserVerification.DISCOURAGED)
    for ((text, value) in values) {
      assertEquals(value, readVerificationOfSignIn("""{"userVerification":"$text"}"""))
      assertEquals(value, readVerificationOfCreation("""{"authenticatorSelection":{"userVerification":"$text"}}"""))
    }
    assertEquals(UserVerification.PREFERRED, readVerificationOfSignIn("""{"authenticatorSelection":{"userVerification":"required"}}"""))
    assertEquals(UserVerification.PREFERRED, readVerificationOfCreation("""{"userVerification":"discouraged"}"""))
  }

  @Test
  fun `a missing or unknown value is preferred`() {
    for (value in listOf("null", "\"\"", "\"Required\"", "\"none\"", "1", "false", "[\"discouraged\"]")) {
      assertEquals(value, UserVerification.PREFERRED, readVerificationOfSignIn("""{"userVerification":$value}"""))
      assertEquals(value, UserVerification.PREFERRED, readVerificationOfCreation("""{"authenticatorSelection":{"userVerification":$value}}"""))
    }
    assertEquals(UserVerification.PREFERRED, readVerificationOfSignIn("{}"))
    for (request in listOf("{}", """{"authenticatorSelection":null}""", """{"authenticatorSelection":"required"}""", """{"authenticatorSelection":{}}""")) {
      assertEquals(request, UserVerification.PREFERRED, readVerificationOfCreation(request))
    }
  }
}
