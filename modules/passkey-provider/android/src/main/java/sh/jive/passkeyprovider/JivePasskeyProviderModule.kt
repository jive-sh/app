package sh.jive.passkeyprovider

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.credentials.CredentialManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.annotation.RequiresApi
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class JivePasskeyProviderModule : Module() {
  private val store: JivePasskeyStore by lazy {
    val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
    JivePasskeyStore(ctx)
  }

  private fun isCredentialProviderEnabled(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
    return isCredentialProviderEnabledApi34(ctx)
  }

  @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
  private fun isCredentialProviderEnabledApi34(ctx: Context): Boolean {
    val manager = ctx.getSystemService(CredentialManager::class.java) ?: return false
    val component = ComponentName(ctx, JiveCredentialProviderService::class.java)
    return runCatching { manager.isEnabledCredentialProviderService(component) }.getOrDefault(false)
  }

  private fun openCredentialProviderSettings(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val credentialIntent = Intent(
        Settings.ACTION_CREDENTIAL_PROVIDER,
        Uri.parse("package:${ctx.packageName}"),
      )
      if (tryLaunchIntent(ctx, credentialIntent)) return true
    }
    return tryLaunchIntent(ctx, Intent(Settings.ACTION_SETTINGS))
  }

  private fun tryLaunchIntent(ctx: Context, intent: Intent): Boolean {
    return try {
      val activity = appContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent)
      }
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false
    }
  }

  override fun definition() = ModuleDefinition {
    Name("JivePasskeyProvider")

    AsyncFunction("syncSession") { sessionToken: String, serverUrl: String ->
      store.saveSession(sessionToken = sessionToken, serverUrl = serverUrl)
    }

    AsyncFunction("syncOrganizations") { organizationsJson: String ->
      store.saveOrganizationsJson(organizationsJson)
    }

    AsyncFunction("syncPasskeys") { identitiesJson: String ->
      store.savePasskeysJson(identitiesJson)
    }

    AsyncFunction("clearAll") {
      store.clearAll()
    }

    AsyncFunction("getProviderState") {
      val ctx = appContext.reactContext
      val supported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
      mapOf(
        "enabled" to (ctx != null && isCredentialProviderEnabled(ctx)),
        "supportsIncrementalUpdates" to supported,
        "supported" to supported,
      )
    }

    AsyncFunction("isProviderEnabled") {
      val ctx = appContext.reactContext
      ctx != null && isCredentialProviderEnabled(ctx)
    }

    AsyncFunction("openProviderSettings") {
      val ctx = appContext.reactContext
      ctx != null && openCredentialProviderSettings(ctx)
    }
  }
}
