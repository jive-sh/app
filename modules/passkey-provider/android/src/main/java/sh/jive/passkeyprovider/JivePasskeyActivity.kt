package sh.jive.passkeyprovider

import android.app.Activity
import android.app.AlertDialog
import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.annotation.RequiresApi
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.GetCredentialResponse
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.domerrors.ConstraintError
import androidx.credentials.exceptions.domerrors.NotAllowedError
import androidx.credentials.exceptions.domerrors.SecurityError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import androidx.credentials.provider.PendingIntentHandler
import java.util.concurrent.Executors

/**
 * Continuation Activity launched by Android 14+ Credential Manager when the user selects a
 * `Jive (<org>)` entry to register or assert a passkey. Each request gets one prompt at most and one answer.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class JivePasskeyActivity : Activity() {
  private val executor = Executors.newSingleThreadExecutor()
  private var prompt: VerificationPrompt? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val mode = intent.getStringExtra(EXTRA_MODE)
    // The manifest keeps this Activity through a rotation. Whatever else made Android start it over ended its request.
    val isStartedOver = savedInstanceState != null
    when (mode) {
      MODE_CREATE -> if (isStartedOver) cancelCreate() else handleCreateRequest()
      MODE_GET -> if (isStartedOver) cancelGet() else handleGetRequest()
      else -> {
        setResult(RESULT_CANCELED)
        finish()
      }
    }
  }

  /** The phone was locked or left. A prompt still open then ends as a cancelled request. */
  override fun onStop() {
    prompt?.close()
    super.onStop()
  }

  override fun onDestroy() {
    executor.shutdownNow()
    super.onDestroy()
  }

  private fun handleCreateRequest() {
    val providerRequest = PendingIntentHandler.retrieveProviderCreateCredentialRequest(intent)
    val publicKeyRequest = providerRequest?.callingRequest as? CreatePublicKeyCredentialRequest
    if (providerRequest == null || publicKeyRequest == null) {
      failCreate(CreateCredentialUnknownException("Missing public key credential creation request"))
      return
    }

    val caller = identifyCaller(providerRequest.callingAppInfo)
    if (caller == null) {
      failCreate(CreatePublicKeyCredentialDomException(SecurityError(), UNKNOWN_CALLER))
      return
    }

    val store = JivePasskeyStore(applicationContext)
    val sessionToken = store.readSessionToken()
    val serverUrl = store.readServerUrl()
    if (sessionToken == null || serverUrl == null) {
      failCreate(CreateCredentialUnknownException("Sign in to the Jive app first"))
      return
    }
    val ceremony = PasskeyCeremony(sessionToken = sessionToken, serverUrl = serverUrl)
    val site = try {
      ceremony.checkCreation(publicKeyRequest.requestJson, caller)
    } catch (error: Exception) {
      failCreate(CreateCredentialUnknownException(error.message))
      return
    }
    val createIn = { org: CachedOrganization ->
      verify(
        userVerification = readVerificationOfCreation(publicKeyRequest.requestJson),
        title = "Create a passkey",
        site = site,
        onRefused = { failCreate(CreatePublicKeyCredentialDomException(ConstraintError(), NO_SCREEN_LOCK)) },
        onCancelled = { cancelCreate() },
        onSettled = { isUserVerified -> executeCreate(store, ceremony, org, publicKeyRequest, caller, isUserVerified) },
      )
    }

    val orgName = intent.getStringExtra(EXTRA_ORG_NAME)
    val selectedOrg = orgName?.let { store.findOrganization(it) }
    if (selectedOrg != null) {
      createIn(selectedOrg)
      return
    }

    val orgs = store.readOrganizations()
    if (orgs.isEmpty()) {
      failCreate(CreateCredentialUnknownException("No Jive organizations synced"))
      return
    }
    showOrganizationPicker(
      title = "Save Passkey in Jive",
      orgs = orgs,
      onSelected = createIn,
      onCancelled = { cancelCreate() },
    )
  }

  private fun executeCreate(
    store: JivePasskeyStore,
    ceremony: PasskeyCeremony,
    org: CachedOrganization,
    request: CreatePublicKeyCredentialRequest,
    caller: RequestCaller,
    isUserVerified: Boolean,
  ) {
    executor.execute {
      try {
        val created = ceremony.create(
          organization = org,
          requestJson = request.requestJson,
          caller = caller,
          isUserVerified = isUserVerified,
        )
        store.upsertPasskey(created.passkey)

        val resultIntent = Intent()
        PendingIntentHandler.setCreateCredentialResponse(
          resultIntent,
          CreatePublicKeyCredentialResponse(created.responseJson),
        )
        runOnUiThread {
          setResult(RESULT_OK, resultIntent)
          finish()
        }
      } catch (error: Exception) {
        failCreate(CreateCredentialUnknownException(error.message ?: "Passkey creation failed"))
      }
    }
  }

  private fun handleGetRequest() {
    val providerRequest = PendingIntentHandler.retrieveProviderGetCredentialRequest(intent)
    val option = providerRequest?.credentialOptions
      ?.filterIsInstance<GetPublicKeyCredentialOption>()
      ?.firstOrNull()
    if (providerRequest == null || option == null) {
      failGet(GetCredentialUnknownException("Missing public key credential request option"))
      return
    }

    val caller = identifyCaller(providerRequest.callingAppInfo)
    if (caller == null) {
      failGet(GetPublicKeyCredentialDomException(SecurityError(), UNKNOWN_CALLER))
      return
    }

    val store = JivePasskeyStore(applicationContext)
    val sessionToken = store.readSessionToken()
    val serverUrl = store.readServerUrl()
    if (sessionToken == null || serverUrl == null) {
      failGet(GetCredentialUnknownException("Sign in to the Jive app first"))
      return
    }

    val organization = intent.getStringExtra(EXTRA_ORG_NAME)?.let { store.findOrganization(it) }
    val passkey = store.readPasskeys().firstOrNull {
      it.organization == organization?.name && it.credentialId == intent.getStringExtra(EXTRA_CREDENTIAL_ID)
    }
    if (organization == null || passkey == null) {
      failGet(GetCredentialUnknownException("Jive no longer has this passkey"))
      return
    }

    val ceremony = PasskeyCeremony(sessionToken = sessionToken, serverUrl = serverUrl)
    val site = try {
      ceremony.checkSignIn(organization, passkey, option.requestJson, caller)
    } catch (error: Exception) {
      failGet(GetCredentialUnknownException(error.message))
      return
    }
    verify(
      userVerification = readVerificationOfSignIn(option.requestJson),
      title = "Sign in with a passkey",
      site = site,
      onRefused = { failGet(GetPublicKeyCredentialDomException(NotAllowedError(), NO_SCREEN_LOCK)) },
      onCancelled = { cancelGet() },
      onSettled = { isUserVerified -> executeGet(ceremony, organization, passkey, option, caller, isUserVerified) },
    )
  }

  private fun executeGet(
    ceremony: PasskeyCeremony,
    organization: CachedOrganization,
    passkey: CachedPasskey,
    option: GetPublicKeyCredentialOption,
    caller: RequestCaller,
    isUserVerified: Boolean,
  ) {
    executor.execute {
      try {
        val responseJson = ceremony.signIn(
          organization = organization,
          passkey = passkey,
          requestJson = option.requestJson,
          clientDataHash = option.clientDataHash,
          caller = caller,
          isUserVerified = isUserVerified,
        )
        val resultIntent = Intent()
        PendingIntentHandler.setGetCredentialResponse(
          resultIntent,
          GetCredentialResponse(PublicKeyCredential(responseJson)),
        )
        runOnUiThread {
          setResult(RESULT_OK, resultIntent)
          finish()
        }
      } catch (error: Exception) {
        failGet(GetCredentialUnknownException(error.message ?: "Passkey assertion failed"))
      }
    }
  }

  /** Runs one of the three: [onSettled] with whether the person passed Android's prompt, or a way to end the request. */
  private fun verify(
    userVerification: UserVerification,
    title: String,
    site: String,
    onRefused: () -> Unit,
    onCancelled: () -> Unit,
    onSettled: (isUserVerified: Boolean) -> Unit,
  ) {
    val hasScreenLock = getSystemService(KeyguardManager::class.java).isDeviceSecure
    when (verificationStepFor(userVerification, hasScreenLock)) {
      VerificationStep.REFUSE -> onRefused()
      VerificationStep.GO_ON_UNVERIFIED -> onSettled(false)
      VerificationStep.PROMPT -> {
        val opened = VerificationPrompt { isUserVerified -> if (isUserVerified) onSettled(true) else onCancelled() }
        prompt = opened
        opened.open(context = this, title = title, site = site)
      }
    }
  }

  private fun showOrganizationPicker(
    title: String,
    orgs: List<CachedOrganization>,
    onSelected: (CachedOrganization) -> Unit,
    onCancelled: () -> Unit,
  ) {
    val labels = orgs.map { it.displayName }.toTypedArray()
    AlertDialog.Builder(this)
      .setTitle(title)
      .setItems(labels) { _, which -> onSelected(orgs[which]) }
      .setNegativeButton("Cancel") { _, _ -> onCancelled() }
      .setOnCancelListener { onCancelled() }
      .show()
  }

  private fun cancelCreate() = failCreate(CreateCredentialCancellationException(CANCELLED))

  private fun cancelGet() = failGet(GetCredentialCancellationException(CANCELLED))

  private fun failCreate(exception: androidx.credentials.exceptions.CreateCredentialException) {
    val resultIntent = Intent()
    PendingIntentHandler.setCreateCredentialException(resultIntent, exception)
    runOnUiThread {
      setResult(RESULT_OK, resultIntent)
      finish()
    }
  }

  private fun failGet(exception: androidx.credentials.exceptions.GetCredentialException) {
    val resultIntent = Intent()
    PendingIntentHandler.setGetCredentialException(resultIntent, exception)
    runOnUiThread {
      setResult(RESULT_OK, resultIntent)
      finish()
    }
  }

  companion object {
    const val EXTRA_MODE = "sh.jive.passkeyprovider.EXTRA_MODE"
    const val EXTRA_ORG_NAME = "sh.jive.passkeyprovider.EXTRA_ORG_NAME"
    const val EXTRA_CREDENTIAL_ID = "sh.jive.passkeyprovider.EXTRA_CREDENTIAL_ID"
    const val MODE_CREATE = "create"
    const val MODE_GET = "get"
    private const val UNKNOWN_CALLER = "Jive doesn't know this app as a browser"
    private const val NO_SCREEN_LOCK = "This phone has no screen lock to verify the person with"
    private const val CANCELLED = "User cancelled"
  }
}
