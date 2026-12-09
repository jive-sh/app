package sh.jive.appinstaller

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.HttpURLConnection
import java.net.URL

/**
 * Installs a newer build of this app: downloads its APK straight into an Android package installer session and commits
 * it. Android asks the person to confirm with one tap (the first time, it also asks to allow this app to install apps);
 * once this app is the installer of record, Android 12 and later may update it without asking.
 */
class AppInstallerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("JiveAppInstaller")

    AsyncFunction("install") { url: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_NO_CONTEXT", "The app has no Android context to install from", null)
        return@AsyncFunction
      }
      // The download runs off the JavaScript thread; the promise settles once Android has the APK.
      Thread {
        try {
          install(context, url)
          promise.resolve(null)
        } catch (failure: Exception) {
          promise.reject("ERR_INSTALL", failure.message ?: "The install failed", failure)
        }
      }.start()
    }
  }

  private fun install(context: Context, url: String) {
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(context.packageName)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    val sessionId = installer.createSession(params)
    try {
      installer.openSession(sessionId).use { session ->
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
          connection.instanceFollowRedirects = true
          if (connection.responseCode !in 200..299) throw IllegalStateException("The download answered ${connection.responseCode}")
          connection.inputStream.use { input ->
            session.openWrite("app.apk", 0, connection.contentLengthLong).use { output ->
              input.copyTo(output)
              session.fsync(output)
            }
          }
        } finally {
          connection.disconnect()
        }
        val status = Intent(InstallStatusReceiver.ACTION).setPackage(context.packageName)
        // Mutable, so the installer can add the session's status and the confirmation screen to it.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
        session.commit(PendingIntent.getBroadcast(context, sessionId, status, flags).intentSender)
      }
    } catch (failure: Exception) {
      installer.abandonSession(sessionId)
      throw failure
    }
  }
}
