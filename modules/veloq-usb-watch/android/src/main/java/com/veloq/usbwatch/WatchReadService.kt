package com.veloq.usbwatch

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/** A connected-device foreground service for the length of a read. Leaving the screen does not stop it. */
class WatchReadService : Service() {
  private var cancel: BroadcastReceiver? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Watch import", NotificationManager.IMPORTANCE_LOW))
    val notice = build(this, 0, 0)
    if (Build.VERSION.SDK_INT >= 29) startForeground(ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE) else startForeground(ID, notice)
    if (cancel == null) {
      val receiver =
        object : BroadcastReceiver() {
          override fun onReceive(context: Context, intent: Intent) {
            WatchHub.get(context).cancel()
          }
        }
      if (Build.VERSION.SDK_INT >= 33) registerReceiver(receiver, IntentFilter(CANCEL), RECEIVER_NOT_EXPORTED) else registerReceiver(receiver, IntentFilter(CANCEL))
      cancel = receiver
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    cancel?.let { unregisterReceiver(it) }
    cancel = null
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "veloq_usb_watch"
    private const val CANCEL = "com.veloq.usbwatch.CANCEL"
    private const val ID = 4152

    private fun build(context: Context, done: Int, total: Int): Notification {
      val cancel = PendingIntent.getBroadcast(context, 0, Intent(CANCEL).setPackage(context.packageName), PendingIntent.FLAG_IMMUTABLE)
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(context)
      return builder
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle("Reading your watch")
        .setContentText(if (total > 0) "$done of $total files" else "Starting")
        .setProgress(total, done, total == 0)
        .setOngoing(true)
        .addAction(Notification.Action.Builder(null, "Cancel", cancel).build())
        .build()
    }

    fun start(context: Context) {
      val intent = Intent(context, WatchReadService::class.java)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, WatchReadService::class.java))
    }

    fun progress(done: Int, total: Int) {
      val context = appContext ?: return
      (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(ID, build(context, done, total))
    }

    @Volatile var appContext: Context? = null
  }
}
