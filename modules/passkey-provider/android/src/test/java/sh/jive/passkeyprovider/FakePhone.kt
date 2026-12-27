package sh.jive.passkeyprovider

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.Signature
import android.content.pm.SigningInfo
import android.credentials.CreateCredentialException
import android.credentials.CreateCredentialResponse
import android.credentials.CredentialOption
import android.credentials.GetCredentialException
import android.credentials.GetCredentialResponse
import android.hardware.biometrics.BiometricPrompt
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Looper
import android.service.credentials.CallingAppInfo
import android.service.credentials.CreateCredentialRequest
import android.service.credentials.CredentialProviderService
import android.service.credentials.GetCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import org.json.JSONObject
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import java.util.concurrent.Executor

/** What a phone around `JivePasskeyActivity` holds in a test: a signed-in Jive with one passkey, and each prompt it was shown. */
internal object FakePhone {
  var server = FakePasskeyServer()
  var sessionToken: String? = "session"
  val prompts = mutableListOf<OpenedPrompt>()
  private val acme = CachedOrganization("acme", "https://acme.example")
  val organizations = listOf(acme)
  val passkeys get() = listOf(passkey(acme.name, "npmjs.com", server.credentialId))

  fun reset() {
    server = FakePasskeyServer()
    sessionToken = "session"
    prompts.clear()
  }

  fun signedBy(certificate: ByteArray): SigningInfo = Shadow.newInstanceOf(SigningInfo::class.java).also {
    shadowOf(it).setSignatures(arrayOf(Signature(certificate)))
  }

  fun intentToSignIn(requestJson: String, caller: CallingAppInfo): Intent {
    val option = GetPublicKeyCredentialOption(requestJson)
    val framework = CredentialOption.Builder(option.type, option.requestData, option.candidateQueryData).build()
    return Intent()
      .putExtra(JivePasskeyActivity.EXTRA_MODE, JivePasskeyActivity.MODE_GET)
      .putExtra(JivePasskeyActivity.EXTRA_ORG_NAME, acme.name)
      .putExtra(JivePasskeyActivity.EXTRA_CREDENTIAL_ID, server.credentialId)
      .putExtra(CredentialProviderService.EXTRA_GET_CREDENTIAL_REQUEST, GetCredentialRequest(caller, listOf(framework)))
  }

  fun intentToCreate(requestJson: String, caller: CallingAppInfo): Intent {
    val request = CreatePublicKeyCredentialRequest(requestJson)
    val person = Bundle().apply { putCharSequence("androidx.credentials.BUNDLE_KEY_USER_ID", "person") }
    val data = Bundle(request.credentialData).apply { putBundle("androidx.credentials.BUNDLE_KEY_REQUEST_DISPLAY_INFO", person) }
    return Intent()
      .putExtra(JivePasskeyActivity.EXTRA_MODE, JivePasskeyActivity.MODE_CREATE)
      .putExtra(JivePasskeyActivity.EXTRA_ORG_NAME, acme.name)
      .putExtra(CredentialProviderService.EXTRA_CREATE_CREDENTIAL_REQUEST, CreateCredentialRequest(caller, request.type, data))
  }
}

/** What the browser gets back from Android: the passkey's response, or the type of the error. */
internal sealed interface Answer {
  data class Passkey(val response: JSONObject) : Answer {
    val flags: Int get() = bytes(response, "authenticatorData")[32].toInt()
  }
  data class Error(val type: String) : Answer
}

internal fun answerOf(activity: Activity): Answer {
  val deadline = System.nanoTime() + 5_000_000_000
  while (!activity.isFinishing && System.nanoTime() < deadline) {
    shadowOf(Looper.getMainLooper()).idle()
    Thread.sleep(5)
  }
  check(activity.isFinishing) { "Jive never answered" }
  val result = shadowOf(activity).resultIntent
  val got = result.getParcelableExtra(CredentialProviderService.EXTRA_GET_CREDENTIAL_RESPONSE, GetCredentialResponse::class.java)
    ?.credential?.data?.getString("androidx.credentials.BUNDLE_KEY_AUTHENTICATION_RESPONSE_JSON")
  val created = result.getParcelableExtra(CredentialProviderService.EXTRA_CREATE_CREDENTIAL_RESPONSE, CreateCredentialResponse::class.java)
    ?.data?.getString("androidx.credentials.BUNDLE_KEY_REGISTRATION_RESPONSE_JSON")
  val json = got ?: created
  if (json != null) return Answer.Passkey(responseOf(json))
  val error = result.getSerializableExtra(CredentialProviderService.EXTRA_GET_CREDENTIAL_EXCEPTION, GetCredentialException::class.java)?.type
    ?: result.getSerializableExtra(CredentialProviderService.EXTRA_CREATE_CREDENTIAL_EXCEPTION, CreateCredentialException::class.java)?.type
  return Answer.Error(checkNotNull(error) { "Jive answered with nothing" })
}

/** One prompt Android was asked to show, which the test then answers as Android would. */
internal class OpenedPrompt(
  val title: String,
  val site: String,
  val authenticators: Int,
  val cancellation: CancellationSignal,
  private val executor: Executor,
  private val callback: BiometricPrompt.AuthenticationCallback,
) {
  fun pass() = tell { onAuthenticationSucceeded(Shadow.newInstanceOf(BiometricPrompt.AuthenticationResult::class.java)) }
  fun failOnce() = tell { onAuthenticationFailed() }
  fun end(error: Int) = tell { onAuthenticationError(error, "ended") }

  private fun tell(event: BiometricPrompt.AuthenticationCallback.() -> Unit) {
    executor.execute { callback.event() }
    shadowOf(Looper.getMainLooper()).idle()
  }
}

@Implements(BiometricPrompt::class)
internal class RecordedBiometricPrompt {
  @RealObject private lateinit var prompt: BiometricPrompt

  @Implementation
  fun authenticate(cancel: CancellationSignal, executor: Executor, callback: BiometricPrompt.AuthenticationCallback) {
    FakePhone.prompts.add(
      OpenedPrompt(
        title = prompt.title.toString(),
        site = prompt.subtitle.toString(),
        authenticators = prompt.allowedAuthenticators,
        cancellation = cancel,
        executor = executor,
        callback = callback,
      ),
    )
  }
}

@Implements(JiveConvexClient::class)
internal class FakeConvexClient {
  @Implementation
  fun requestOrganizationAccessToken(serverUrl: String, sessionToken: String, organization: String): String =
    FakePhone.server.requestOrganizationAccessToken(serverUrl, sessionToken, organization)

  @Implementation
  fun createPasskey(orgConvexUrl: String, accessToken: String, rpId: String, origin: String, challenge: String): OrgPasskeyResult =
    FakePhone.server.createPasskey(orgConvexUrl, accessToken, rpId, origin, challenge)

  @Implementation
  fun signPasskeyAssertion(orgConvexUrl: String, accessToken: String, rpId: String, credentialId: String, signedBytes: ByteArray): ByteArray =
    FakePhone.server.signPasskeyAssertion(orgConvexUrl, accessToken, rpId, credentialId, signedBytes)
}

/** The real store keeps its values under a key of Android's Keystore, which a unit test doesn't have. */
@Suppress("TestFunctionName", "UNUSED_PARAMETER")
@Implements(JivePasskeyStore::class)
internal class FakePasskeyStore {
  @Implementation
  fun __constructor__(context: Context) = Unit

  @Implementation
  fun readSessionToken(): String? = FakePhone.sessionToken

  @Implementation
  fun readServerUrl(): String = "https://jive.example"

  @Implementation
  fun readOrganizations(): List<CachedOrganization> = FakePhone.organizations

  @Implementation
  fun findOrganization(name: String): CachedOrganization? = FakePhone.organizations.firstOrNull { it.name == name }

  @Implementation
  fun readPasskeys(): List<CachedPasskey> = FakePhone.passkeys

  @Implementation
  fun upsertPasskey(passkey: CachedPasskey) = Unit
}
