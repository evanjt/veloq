package com.veloq.recording

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.io.File

internal const val ACTION_EXTRA = "veloq.recording.action"
internal const val SESSION_EXTRA = "veloq.recording.session"
internal const val BROADCAST_ACTION = "com.veloq.recording.NOTIFICATION_ACTION"
private const val PENDING_FILE = "recording-notification-actions.txt"

/**
 * The notification's buttons. A button can be pressed after Android has torn the
 * JavaScript runtime down while the foreground service kept the notification up,
 * so a press with no listener is written to a file the module drains when a
 * runtime next installs its listener, rather than being dropped.
 */
class RecordingActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.getStringExtra(ACTION_EXTRA) ?: return
    val session = intent.getLongExtra(SESSION_EXTRA, 0L)
    if (VeloqRecordingNotificationModule.dispatch(action, session)) return
    appendPending(context, action, session)
  }

  companion object {
    private fun file(context: Context) = File(context.filesDir, PENDING_FILE)

    /**
     * One line per press, `<session>\t<action>\t<pressed at, epoch ms>`, so a drain can tell whose
     * it is and when it happened: a drain can come minutes after the press.
     */
    fun appendPending(
      context: Context,
      action: String,
      session: Long,
      pressedAt: Long = System.currentTimeMillis()
    ) = appendPendingTo(file(context), action, session, pressedAt)

    internal fun appendPendingTo(file: File, action: String, session: Long, pressedAt: Long) {
      file.appendText("$session\t$action\t$pressedAt\n")
    }

    /** Oldest first, and the queue is emptied by the read. */
    fun drainPending(context: Context): List<String> = drainPendingFrom(file(context))

    internal fun drainPendingFrom(f: File): List<String> {
      if (!f.exists()) return emptyList()
      val lines = f.readLines().filter { it.isNotBlank() }
      f.delete()
      return lines
    }
  }
}
