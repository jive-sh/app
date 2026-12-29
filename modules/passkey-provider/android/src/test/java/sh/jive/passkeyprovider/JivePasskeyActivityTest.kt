package sh.jive.passkeyprovider

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Bundle
import android.service.credentials.CallingAppInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config

/** One request from a website through Jive's screen, with Android's prompt answered as a person would. */
@RunWith(RobolectricTestRunner::class)
@Config(
  sdk = [35],
  manifest = Config.NONE,
  shadows = [RecordedBiometricPrompt::class, FakeConvexClient::class, FakePasskeyStore::class],
)
class JivePasskeyActivityTest {
  /** The two things a website asks for, and what tells them apart in an answer. */
  private enum class Ask(val title: String, val attested: Int, val cancelled: String, val noScreenLock: String) {
    CREATE(
      title = "Create a passkey",
      attested = 0x40,
      cancelled = "android.credentials.CreateCredentialException.TYPE_USER_CANCELED",
      noScreenLock = "androidx.credentials.TYPE_CREATE_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.TYPE_CONSTRAINT_ERROR",
    ),
    SIGN_IN(
      title = "Sign in with a passkey",
      attested = 0,
      cancelled = "android.credentials.GetCredentialException.TYPE_USER_CANCELED",
      noScreenLock = "androidx.credentials.TYPE_GET_PUBLIC_KEY_CREDENTIAL_DOM_EXCEPTION/androidx.credentials.TYPE_NOT_ALLOWED_ERROR",
    ),
  }

  private val phone = FakePhone
  private val caller get() = CallingAppInfo("com.example.app", phone.signedBy("a certificate".toByteArray()))

  @Before
  fun reset() {
    phone.reset()
    setScreenLock(true)
  }

  private fun setScreenLock(isSet: Boolean) {
    val keyguard = RuntimeEnvironment.getApplication().getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
    shadowOf(keyguard).setIsDeviceSecure(isSet)
  }

  /** [userVerification] is written into the request as it is. */
  private fun intentFor(ask: Ask, userVerification: String): Intent = when (ask) {
    Ask.CREATE -> phone.intentToCreate(
      """{"challenge":"Y2hhbGxlbmdl","rp":{"id":"npmjs.com","name":"npm"},"user":{"id":"cGVyc29u","name":"person","displayName":"Person"},"authenticatorSelection":{$userVerification}}""",
      caller,
    )
    Ask.SIGN_IN -> phone.intentToSignIn(
      """{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","allowCredentials":[{"type":"public-key","id":"${phone.server.credentialId}"}]${if (userVerification.isEmpty()) "" else ","}$userVerification}""",
      caller,
    )
  }

  private fun open(intent: Intent): ActivityController<JivePasskeyActivity> =
    Robolectric.buildActivity(JivePasskeyActivity::class.java, intent).setup()

  private fun forEachAsk(check: (Ask) -> Unit) = Ask.entries.forEach { ask ->
    reset()
    check(ask)
  }

  @Test
  fun `the server is asked only after the prompt, which says what happens and for which site`() = forEachAsk { ask ->
    for (userVerification in listOf(""""userVerification":"required"""", """"userVerification":"preferred"""", "")) {
      phone.reset()
      val activity = open(intentFor(ask, userVerification)).get()
      val prompt = phone.prompts.single()
      assertEquals(ask.title, prompt.title)
      assertEquals("npmjs.com", prompt.site)
      assertEquals(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL, prompt.authenticators)
      assertEquals(emptyList<String>(), phone.server.calls)
      assertFalse(activity.isFinishing)

      prompt.pass()
      assertEquals(0x05 or ask.attested, (answerOf(activity) as Answer.Passkey).flags)
      assertEquals(1, phone.server.calls.size)
      assertEquals(1, phone.prompts.size)
    }
  }

  @Test
  fun `a website that discourages it gets a passkey without a prompt, marked unverified`() = forEachAsk { ask ->
    val activity = open(intentFor(ask, """"userVerification":"discouraged"""")).get()
    assertEquals(0x01 or ask.attested, (answerOf(activity) as Answer.Passkey).flags)
    assertEquals(emptyList<OpenedPrompt>(), phone.prompts)
  }

  @Test
  fun `without a screen lock a website that requires it is refused and one that prefers it is told the truth`() = forEachAsk { ask ->
    setScreenLock(false)
    assertEquals(Answer.Error(ask.noScreenLock), answerOf(open(intentFor(ask, """"userVerification":"required"""")).get()))
    assertEquals(emptyList<String>(), phone.server.calls)

    val preferred = open(intentFor(ask, """"userVerification":"preferred"""")).get()
    assertEquals(0x01 or ask.attested, (answerOf(preferred) as Answer.Passkey).flags)
    assertEquals(emptyList<OpenedPrompt>(), phone.prompts)
  }

  @Test
  fun `a prompt that ends any other way asks the server nothing and cancels the request`() = forEachAsk { ask ->
    val ends = listOf(
      BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED,
      BiometricPrompt.BIOMETRIC_ERROR_CANCELED,
      BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT,
      BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT,
      BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL,
    )
    for (end in ends) {
      phone.reset()
      val activity = open(intentFor(ask, "")).get()
      phone.prompts.single().end(end)
      assertEquals(Answer.Error(ask.cancelled), answerOf(activity))
      phone.prompts.single().pass()
      assertEquals(emptyList<String>(), phone.server.calls)
    }
  }

  @Test
  fun `a wrong finger or PIN leaves the prompt open`() = forEachAsk { ask ->
    val activity = open(intentFor(ask, "")).get()
    phone.prompts.single().failOnce()
    assertFalse(activity.isFinishing)
    assertEquals(emptyList<String>(), phone.server.calls)
    phone.prompts.single().pass()
    assertEquals(0x05 or ask.attested, (answerOf(activity) as Answer.Passkey).flags)
  }

  @Test
  fun `locking or leaving the phone closes the prompt and cancels the request, even if a success comes late`() = forEachAsk { ask ->
    val controller = open(intentFor(ask, ""))
    controller.pause().stop()
    val prompt = phone.prompts.single()
    assertTrue(prompt.cancellation.isCanceled)
    assertEquals(Answer.Error(ask.cancelled), answerOf(controller.get()))
    prompt.pass()
    controller.destroy()
    prompt.pass()
    assertEquals(Answer.Error(ask.cancelled), answerOf(controller.get()))
    assertEquals(emptyList<String>(), phone.server.calls)
  }

  @Test
  fun `a screen Android starts over cancels its request instead of prompting again`() = forEachAsk { ask ->
    val again = Robolectric.buildActivity(JivePasskeyActivity::class.java, intentFor(ask, "")).create(Bundle()).get()
    assertEquals(Answer.Error(ask.cancelled), answerOf(again))
    assertEquals(emptyList<OpenedPrompt>(), phone.prompts)
    assertEquals(emptyList<String>(), phone.server.calls)
  }

  @Test
  fun `nobody is prompted for a request that is refused anyway`() {
    val person = """"user":{"id":"cGVyc29u","name":"person","displayName":"Person"}"""
    val refused = listOf(
      phone.intentToSignIn("""{"challenge":"Y2hhbGxlbmdl","rpId":"npmjs.com","allowCredentials":[{"type":"public-key","id":"other"}]}""", caller),
      phone.intentToSignIn("""{"challenge":"Y2hhbGxlbmdl","rpId":"github.com"}""", caller),
      phone.intentToSignIn("""{"challenge":"Y2hhbGxlbmdl"}""", caller),
      phone.intentToSignIn("""{"rpId":"npmjs.com"}""", caller),
      phone.intentToCreate("""{"challenge":"Y2hhbGxlbmdl","rp":{"name":"npm"},$person}""", caller),
      phone.intentToCreate("""{"rp":{"id":"npmjs.com","name":"npm"},$person}""", caller),
    )
    for (intent in refused) assertTrue(answerOf(open(intent).get()) is Answer.Error)

    phone.orgMasterKey = null
    for (ask in Ask.entries) assertTrue(answerOf(open(intentFor(ask, "")).get()) is Answer.Error)

    assertEquals(emptyList<OpenedPrompt>(), phone.prompts)
    assertEquals(emptyList<String>(), phone.server.calls)
  }
}
