Pod::Spec.new do |s|
  s.name           = 'JiveInstalledAppVersion'
  s.version        = '1.0.0'
  s.summary        = 'Reads the version of another installed app on Android; answers nothing on iOS and macOS'
  s.description    = 'iOS and macOS let no app read another app\'s version, so getInstalledAppVersion answers nil there.'
  s.author         = 'Jive'
  s.homepage       = 'https://jive.sh'
  s.platforms      = {
    :ios => '17.0',
    :osx => '14.0'
  }
  s.source         = { :git => 'https://github.com/jive-sh/app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.swift_version = '5.0'

  s.source_files = '**/*.swift'
end
