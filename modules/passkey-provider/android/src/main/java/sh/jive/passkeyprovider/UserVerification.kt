package sh.jive.passkeyprovider

/** Whether a website wants proof that the person is the phone's owner: WebAuthn's `userVerification`. */
internal enum class UserVerification { REQUIRED, PREFERRED, DISCOURAGED }

/** What Jive does about it before it makes a passkey or signs in with one. */
internal enum class VerificationStep { PROMPT, GO_ON_UNVERIFIED, REFUSE }

internal fun verificationStepFor(userVerification: UserVerification, hasScreenLock: Boolean): VerificationStep = when (userVerification) {
  UserVerification.REQUIRED -> if (hasScreenLock) VerificationStep.PROMPT else VerificationStep.REFUSE
  UserVerification.PREFERRED -> if (hasScreenLock) VerificationStep.PROMPT else VerificationStep.GO_ON_UNVERIFIED
  UserVerification.DISCOURAGED -> VerificationStep.GO_ON_UNVERIFIED
}
