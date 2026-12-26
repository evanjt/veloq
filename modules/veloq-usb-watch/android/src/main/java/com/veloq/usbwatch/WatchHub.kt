package com.veloq.usbwatch

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import java.io.File
import java.util.concurrent.Executors

/** Keeps the saved session in the app's private preferences. */
class PreferenceStore(context: Context) : SessionStore {
  private val prefs = context.getSharedPreferences("veloq_usb_watch", Context.MODE_PRIVATE)

  override fun load() = SavedSession(prefs.getBoolean("enabled", false), prefs.getBoolean("traffic", false), prefs.getInt("faults", 0))

  override fun save(saved: SavedSession) {
    // Committed, not applied: the write must land before the first byte goes out.
    prefs.edit().putBoolean("enabled", saved.enabled).putBoolean("traffic", saved.trafficMayBeLive).putInt("faults", saved.faults).commit()
  }
}

/** The one session in the process, outside any screen. One worker runs every request in turn. */
object WatchHub {
  @Volatile private var session: WatchSession? = null
  @Volatile var listener: ((String) -> Unit)? = null
  @Volatile var progressListener: ((Int, Int) -> Unit)? = null
  private val worker = Executors.newSingleThreadExecutor { Thread(it, "veloq-usb-watch").apply { isDaemon = true } }
  private var detachReceiver: BroadcastReceiver? = null

  @Synchronized
  fun get(context: Context): WatchSession {
    session?.let { return it }
    val app = context.applicationContext
    val created =
      WatchSession(
        PreferenceStore(app),
        File(app.filesDir, "watch-staging"),
        onState = { state ->
          listener?.invoke(state.name.replaceFirstChar { it.lowercase() })
          if (state == WatchState.Reading) WatchReadService.start(app) else if (state != WatchState.Preparing) WatchReadService.stop(app)
        },
        onProgress = { done, total ->
          WatchReadService.progress(done, total)
          progressListener?.invoke(done, total)
        },
      )
    session = created
    created.launch()
    registerDetach(app)
    return created
  }

  /** Runs a request on the worker in turn with the others and waits for its answer. */
  fun <T> call(block: () -> T): T? =
    try {
      worker.submit<T> { block() }.get()
    } catch (_: Exception) {
      null
    }

  fun run(block: () -> Unit) {
    worker.execute {
      try {
        block()
      } catch (_: RuntimeException) {
      }
    }
  }

  fun setComponentEnabled(context: Context, on: Boolean) {
    val state = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    context.packageManager.setComponentEnabledSetting(android.content.ComponentName(context, WatchAttachActivity::class.java), state, PackageManager.DONT_KILL_APP)
  }

  fun attach(context: Context, device: UsbDevice) {
    val app = context.applicationContext
    val hub = get(app)
    run { hub.attach { access(app, device) } }
  }

  fun tap(context: Context, device: UsbDevice?) {
    val app = context.applicationContext
    val hub = get(app)
    run { hub.tap { access(app, device ?: firstDevice(app)) } }
  }

  /** Whether the device list holds a watch the matcher accepts. */
  fun listed(context: Context): Boolean {
    val manager = context.applicationContext.getSystemService(Context.USB_SERVICE) as UsbManager
    return manager.deviceList.values.any { WatchMatch.accepts(UsbWatchTransport.describe(it)) }
  }

  private fun firstDevice(context: Context): UsbDevice? = (context.getSystemService(Context.USB_SERVICE) as UsbManager).deviceList.values.firstOrNull()

  private fun access(context: Context, device: UsbDevice?): Access {
    if (device == null) return Access.Refused
    val manager = context.getSystemService(Context.USB_SERVICE) as UsbManager
    if (!WatchMatch.accepts(UsbWatchTransport.describe(device))) return Access.Refused
    if (!manager.hasPermission(device)) {
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
      manager.requestPermission(device, PendingIntent.getBroadcast(context, 0, Intent(PERMISSION).setPackage(context.packageName), flags))
      return Access.NeedsPermission
    }
    // The serial needs the permission the athlete just granted, and is absent on some watches.
    val serial = (try { device.serialNumber } catch (_: SecurityException) { null }) ?: "${device.vendorId}:${device.productId}"
    return UsbWatchTransport.open(manager, device)?.let { Access.Granted(it, device.productName, serial) } ?: Access.Refused
  }

  private fun registerDetach(app: Context) {
    val receiver =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          when (intent.action) {
            UsbManager.ACTION_USB_DEVICE_DETACHED -> session?.detach()
            PERMISSION -> if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) tap(app, null)
          }
        }
      }
    val filter = IntentFilter(UsbManager.ACTION_USB_DEVICE_DETACHED).apply { addAction(PERMISSION) }
    if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED) else app.registerReceiver(receiver, filter)
    detachReceiver = receiver
  }

  private const val PERMISSION = "com.veloq.usbwatch.PERMISSION"
}
