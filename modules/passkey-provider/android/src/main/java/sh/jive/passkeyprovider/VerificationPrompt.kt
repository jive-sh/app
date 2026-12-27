package sh.jive.passkeyprovider

import android.content.Context
import android.hardware.biometrics.BiometricManager.Authenticators
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.annotation.RequiresApi

/**
 * Android's own prompt for a fingerprint, a face or the screen lock, for one request. It answers exactly once: true only
 * when Android says the person passed, and false for anything else that ends it.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
internal class VerificationPrompt(private val onAnswer: (isUserVerified: Boolean) -> Unit) : BiometricPrompt.AuthenticationCallback() {
  private val cancellation = CancellationSignal()
  private var isAnswered = false

  fun open(context: Context, title: String, site: String) {
    BiometricPrompt.Builder(context)
      .setTitle(title)
      .setSubtitle(site)
      .setAllowedAuthenticators(Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL)
      .build()
      .authenticate(cancellation, context.mainExecutor, this)
  }

  /** Takes the prompt off the screen. A success that arrives after this no longer counts. */
  fun close() {
    answer(false)
    cancellation.cancel()
  }

  override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = answer(true)

  /** Cancelled, timed out or locked out. A wrong finger or PIN isn't this: Android lets the person try again. */
  override fun onAuthenticationError(errorCode: Int, errString: CharSequence) = answer(false)

  private fun answer(isUserVerified: Boolean) {
    if (isAnswered) return
    isAnswered = true
    onAnswer(isUserVerified)
  }
}
