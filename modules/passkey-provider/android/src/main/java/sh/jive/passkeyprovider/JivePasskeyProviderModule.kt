package sh.jive.passkeyprovider

import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class JivePasskeyProviderModule : Module() {
  private val store: JivePasskeyStore by lazy {
    val ctx = appContext.reactContext ?: throw IllegalStateException("React context unavailable")
    JivePasskeyStore(ctx)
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
      mapOf(
        "enabled" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE),
        "supportsIncrementalUpdates" to true,
      )
    }
  }
}
