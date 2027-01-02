Pod::Spec.new do |s|
  s.name           = 'JivePasskeyProvider'
  s.version        = '1.0.0'
  s.summary        = 'Shared Keychain, App Group, and ASCredentialIdentityStore bridge for Jive OS Passkey Provider'
  s.description    = 'Mirrors the Jive session token, organizations, and registered passkey identities to the native AutoFill Credential Provider Extension on iOS 17+ and macOS 14+.'
  s.author         = 'Jive'
  s.homepage       = 'https://jive.sh'
  # The app's own minimum: Expo leaves a pod that asks for a newer iOS out of the app. The code checks for iOS 17 itself.
  s.platforms      = {
    :ios => '16.4',
    :osx => '14.0'
  }
  s.source         = { :git => 'https://github.com/jive-sh/app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AuthenticationServices', 'Security', 'Foundation'
  s.swift_version = '5.0'

  s.source_files = '**/*.swift'
end
