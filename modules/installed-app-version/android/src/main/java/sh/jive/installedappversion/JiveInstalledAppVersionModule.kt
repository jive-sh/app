package sh.jive.installedappversion

import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class JiveInstalledAppVersionModule : Module() {
  private fun getPackageInfo(packageManager: PackageManager, packageName: String): PackageInfo =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
    } else {
      @Suppress("DEPRECATION")
      packageManager.getPackageInfo(packageName, 0)
    }

  override fun definition() = ModuleDefinition {
    Name("JiveInstalledAppVersion")

    /** The app's version name, or null when it isn't installed or this app's manifest doesn't name it in `<queries>`. */
    AsyncFunction("getInstalledAppVersion") { packageName: String ->
      val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
      try {
        getPackageInfo(ctx.packageManager, packageName).versionName
      } catch (_: PackageManager.NameNotFoundException) {
        null
      }
    }
  }
}
