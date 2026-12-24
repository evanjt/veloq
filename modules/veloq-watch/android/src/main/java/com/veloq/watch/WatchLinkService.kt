package com.veloq.watch

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.veloq.recording.ForegroundStopGate
import com.veloq.recording.ServiceAction
import com.veloq.recording.ServiceNotice
import com.veloq.recording.VeloqRecordingNotificationModule

/**
 * The channel suffix a workout's notification is posted over. The recording module finds a
 * service's notification by this suffix and puts the workout on it, so a lift followed on a watch
 * shows one notification rather than two.
 */
const val RECORDING_CHANNEL_SUFFIX = "veloq-indoor-recording"

/**
 * The foreground service the watch link holds while it is started.
 *
 * Android freezes a backgrounded app that holds no foreground service, and with it the receiver
 * Garmin Connect's broadcasts reach, so a lift followed with the phone locked would hear nothing
 * until the screen came back. This service does nothing but exist. Its type is the one for keeping
 * a connection to an external device, which the watch is.
 */
class WatchLinkService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val spec = ServiceNotice.fromIntent(this, intent)
    getSystemService(NotificationManager::class.java)?.createNotificationChannel(
      NotificationChannel(channelId(this), spec.title, NotificationManager.IMPORTANCE_LOW)
    )
    val notification = ServiceNotice.build(this, channelId(this), spec)
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, foregroundType())
    } catch (e: Exception) {
      // `start` checks the prerequisites first, so this is a platform that added one. A service
      // that is not in the foreground only earns a kill, and the link still works on screen.
      Log.w(TAG, "watch link service refused", e)
      stopSelf()
    }
    // A stop that arrived before the foreground was reached is due now that it has been.
    if (gate.foregroundReached()) stopSelf()
    // A lift's own notification posts over this one, and a post that found no service to replace
    // is made again now that there is one.
    else VeloqRecordingNotificationModule.serviceReachedForeground()
    // A process that died has no link to hold.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private fun foregroundType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
    } else {
      0
    }

  companion object {
    private const val TAG = "VeloqWatchService"
    private const val NOTIFICATION_ID = 0x5e11

    // From Android 14 this service type starts only for an app holding one of the device
    // permissions, and Bluetooth connect is the one the app already asks for.
    private const val CHECKED_FROM_SDK = 34

    private val gate = ForegroundStopGate()

    fun channelId(context: Context) = "${context.packageName}:$RECORDING_CHANNEL_SUFFIX"

    /**
     * True when the service was asked for. False when its prerequisite is missing or Android
     * refused a start from the background.
     */
    fun start(context: Context, title: String, session: Long, actions: List<ServiceAction>): Boolean {
      val granted = Build.VERSION.SDK_INT < CHECKED_FROM_SDK ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) ==
        PackageManager.PERMISSION_GRANTED
      if (!granted) return false
      val intent = ServiceNotice.putExtras(
        Intent(context, WatchLinkService::class.java),
        title,
        session,
        actions
      )
      gate.startAsked()
      return try {
        ContextCompat.startForegroundService(context, intent)
        true
      } catch (e: IllegalStateException) {
        // ForegroundServiceStartNotAllowedException: the app is not in front.
        Log.w(TAG, "watch link service not allowed to start", e)
        startFailed(context)
        false
      } catch (e: SecurityException) {
        Log.w(TAG, "watch link service not permitted", e)
        startFailed(context)
        false
      }
    }

    fun stop(context: Context) {
      if (gate.stopAsked()) context.stopService(Intent(context, WatchLinkService::class.java))
    }

    // A refused start never reaches the foreground, so a stop held for it is due now.
    private fun startFailed(context: Context) {
      if (gate.startRefused()) context.stopService(Intent(context, WatchLinkService::class.java))
    }
  }
}
