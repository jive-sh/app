package sh.jive.passkeyprovider

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.CancellationSignal
import android.os.OutcomeReceiver
import androidx.annotation.RequiresApi
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialUnknownException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.provider.BeginCreateCredentialRequest
import androidx.credentials.provider.BeginCreateCredentialResponse
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest
import androidx.credentials.provider.BeginGetCredentialRequest
import androidx.credentials.provider.BeginGetCredentialResponse
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption
import androidx.credentials.provider.CallingAppInfo
import androidx.credentials.provider.CreateEntry
import androidx.credentials.provider.CredentialEntry
import androidx.credentials.provider.CredentialProviderService
import androidx.credentials.provider.ProviderClearCredentialStateRequest
import androidx.credentials.provider.PublicKeyCredentialEntry
import java.util.concurrent.atomic.AtomicInteger

/**
 * Android 14+ (API 34+) Credential Provider Service exposing Jive organization passkeys
 * (`Jive (<org>)`) directly in the OS Credential Manager sheet across browsers and apps.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class JiveCredentialProviderService : CredentialProviderService() {
  private val requestCodeCounter = AtomicInteger(1000)

  override fun onBeginCreateCredentialRequest(
    request: BeginCreateCredentialRequest,
    cancellationSignal: CancellationSignal,
    callback: OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException>,
  ) {
    if (request !is BeginCreatePublicKeyCredentialRequest) {
      callback.onResult(BeginCreateCredentialResponse(emptyList()))
      return
    }

    try {
      val store = JivePasskeyStore(applicationContext)
      if (store.readSessionToken() == null || store.readServerUrl() == null || isRefused(request.callingAppInfo)) {
        callback.onResult(BeginCreateCredentialResponse(emptyList()))
        return
      }
      val orgs = store.readOrganizations()
      val createEntries = orgs.map { org ->
        val pendingIntent = buildPendingIntent(
          mode = JivePasskeyActivity.MODE_CREATE,
          organization = org.name,
          credentialId = null,
        )
        CreateEntry.Builder(
          accountName = org.displayName,
          pendingIntent = pendingIntent,
        )
          .setDescription("Organization passkey managed by ${org.displayName}")
          .build()
      }
      callback.onResult(BeginCreateCredentialResponse(createEntries))
    } catch (error: Exception) {
      callback.onError(CreateCredentialUnknownException(error.message))
    }
  }

  override fun onBeginGetCredentialRequest(
    request: BeginGetCredentialRequest,
    cancellationSignal: CancellationSignal,
    callback: OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException>,
  ) {
    try {
      val store = JivePasskeyStore(applicationContext)
      if (store.readSessionToken() == null || store.readServerUrl() == null || isRefused(request.callingAppInfo)) {
        callback.onResult(BeginGetCredentialResponse())
        return
      }

      val ownedOrganizations = store.readOrganizations()
      val cachedPasskeys = store.readPasskeys()
      val caller = request.callingAppInfo?.let { identifyCaller(it) }
      val entries = mutableListOf<CredentialEntry>()

      for (option in request.beginGetCredentialOptions) {
        if (option !is BeginGetPublicKeyCredentialOption) continue
        val signInRequest = readSignInRequest(option.requestJson, caller) ?: continue
        for (passkey in passkeysFor(signInRequest, cachedPasskeys, ownedOrganizations)) {
          val pendingIntent = buildPendingIntent(
            mode = JivePasskeyActivity.MODE_GET,
            organization = passkey.organization,
            credentialId = passkey.credentialId,
          )
          entries.add(
            PublicKeyCredentialEntry.Builder(
              context = applicationContext,
              username = passkey.displayName,
              pendingIntent = pendingIntent,
              beginGetPublicKeyCredentialOption = option,
            )
              .setDisplayName(passkey.rpId)
              .build(),
          )
        }
      }

      callback.onResult(BeginGetCredentialResponse(credentialEntries = entries))
    } catch (error: Exception) {
      callback.onError(GetCredentialUnknownException(error.message))
    }
  }

  override fun onClearCredentialStateRequest(
    request: ProviderClearCredentialStateRequest,
    cancellationSignal: CancellationSignal,
    callback: OutcomeReceiver<Void?, ClearCredentialException>,
  ) {
    callback.onResult(null)
  }

  /** Whether the Activity would refuse this caller. Android leaves the caller out here when the caller asks it to. */
  private fun isRefused(callingAppInfo: CallingAppInfo?): Boolean = callingAppInfo != null && identifyCaller(callingAppInfo) == null

  private fun buildPendingIntent(
    mode: String,
    organization: String,
    credentialId: String?,
  ): PendingIntent {
    val intent = Intent(applicationContext, JivePasskeyActivity::class.java).apply {
      action = "sh.jive.passkeyprovider.$mode"
      putExtra(JivePasskeyActivity.EXTRA_MODE, mode)
      putExtra(JivePasskeyActivity.EXTRA_ORG_NAME, organization)
      if (credentialId != null) {
        putExtra(JivePasskeyActivity.EXTRA_CREDENTIAL_ID, credentialId)
      }
    }
    return PendingIntent.getActivity(
      applicationContext,
      requestCodeCounter.incrementAndGet(),
      intent,
      PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }
}
