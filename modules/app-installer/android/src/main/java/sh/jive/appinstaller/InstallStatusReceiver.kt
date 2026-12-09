package sh.jive.appinstaller

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

/** Hears how an install session ended; when Android needs the person to confirm, it opens Android's confirmation. */
class InstallStatusReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE) != PackageInstaller.STATUS_PENDING_USER_ACTION) return
    val confirmation = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
      @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
    } ?: return
    context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  companion object {
    const val ACTION = "sh.jive.appinstaller.INSTALL_STATUS"
  }
}
