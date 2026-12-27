import ExpoModulesCore

public final class JiveInstalledAppVersionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("JiveInstalledAppVersion")

    // iOS and macOS don't let an app read another app's version.
    AsyncFunction("getInstalledAppVersion") { (_: String) -> String? in
      return nil
    }
  }
}
