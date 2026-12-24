package com.veloq.watch

import android.content.BroadcastReceiver
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import android.content.ServiceConnection
import android.util.Log
import com.garmin.android.connectiq.ConnectIQ
import com.garmin.android.connectiq.IQApp
import com.garmin.android.connectiq.IQDevice
import com.garmin.monkeybrains.serialization.Serializer

private const val TAG = "VeloqWatch"

/**
 * The bytes [message] takes serialised as the library serialises it before a send, which is the
 * count its own size limit reads.
 */
internal fun serialisedSize(message: Map<String, Any?>): Int = Serializer.serialize(message).size

/**
 * One opening of Garmin's companion library, as [GarminLibrary].
 *
 * The library is one instance per process, and its own shutdown releases less than its initialise
 * made. A bind Garmin Connect has not answered yet stays bound, so its late answer goes to the
 * next start's listener and that start's own bind is never answered. A shutdown before the library
 * counts itself initialised does nothing at all, and an initialise that finds Garmin Connect
 * missing registers its receiver twice. So the library is handed a context that keeps every
 * receiver and binding made through it, and [close] releases what the library's shutdown left.
 */
internal class ConnectIQLibrary(application: Context) : GarminLibrary {
  private val context = HeldContext(application)
  private val sdk = ConnectIQ.getInstance(application, ConnectIQ.IQConnectType.WIRELESS)
  private val apps = HashMap<String, IQApp>()
  private val devices = HashMap<Long, IQDevice>()

  override fun initialize(events: LibraryEvents) {
    sdk.initialize(context, false, object : ConnectIQ.ConnectIQListener {
      override fun onSdkReady() = events.onReady()

      override fun onInitializeError(status: ConnectIQ.IQSdkErrorStatus?) = events.onInitializeError(status?.name)

      override fun onSdkShutDown() = events.onShutDown()
    })
  }

  override fun close() {
    runCatching { sdk.unregisterAllForEvents() }
    runCatching { sdk.shutdown(context) }
    context.release()
  }

  override fun knownDevices(): List<WatchDevice> = watches(sdk.knownDevices)

  override fun connectedDevices(): List<WatchDevice> = watches(sdk.connectedDevices)

  override fun onDeviceEvents(device: WatchDevice, changed: (connected: Boolean) -> Unit) {
    sdk.registerForDeviceEvents(device(device)) { _, status -> changed(status == ConnectIQ.IQDeviceStatus.CONNECTED) }
  }

  override fun onAppEvents(device: WatchDevice, appId: String, heard: (List<Any?>?, String) -> Unit) {
    sdk.registerForAppEvents(device(device), app(appId)) { _, _, data, status ->
      heard(data, status?.name ?: "UNKNOWN")
    }
  }

  override fun offAppEvents(device: WatchDevice, appId: String) {
    sdk.unregisterForApplicationEvents(device(device), app(appId))
  }

  override fun send(device: WatchDevice, appId: String, message: Map<String, Any?>, answered: (String) -> Unit) {
    sdk.sendMessage(device(device), app(appId), message) { _, _, status -> answered(status?.name ?: "UNKNOWN") }
  }

  override fun appInfo(device: WatchDevice, appId: String, answered: (Boolean, Int?) -> Unit) {
    sdk.getApplicationInfo(appId, device(device), object : ConnectIQ.IQApplicationInfoListener {
      override fun onApplicationInfoReceived(info: IQApp?) {
        answered(true, info?.let { runCatching { it.version() }.getOrNull() })
      }

      override fun onApplicationNotInstalled(applicationId: String?) {
        answered(false, null)
      }
    })
  }

  override fun openStore(appId: String) {
    sdk.openStore(appId)
  }

  private fun app(id: String): IQApp = apps.getOrPut(id) { IQApp(id) }

  // The library matches a watch by its identifier, so the one it listed is handed back.
  private fun device(watch: WatchDevice): IQDevice = devices[watch.id] ?: IQDevice(watch.id, watch.name)

  private fun watches(listed: List<IQDevice>?): List<WatchDevice> = listed.orEmpty().map { device ->
    devices[device.deviceIdentifier] = device
    WatchDevice(device.deviceIdentifier, device.friendlyName)
  }
}

/**
 * The application context, keeping each receiver registered and each service bound through it
 * until it is released here or by its owner.
 */
private class HeldContext(base: Context) : ContextWrapper(base) {
  private val receivers = mutableListOf<GuardedReceiver>()
  private val connections = mutableListOf<ServiceConnection>()

  override fun registerReceiver(receiver: BroadcastReceiver?, filter: IntentFilter?): Intent? =
    super.registerReceiver(guard(receiver), filter)

  override fun registerReceiver(receiver: BroadcastReceiver?, filter: IntentFilter?, flags: Int): Intent? =
    super.registerReceiver(guard(receiver), filter, flags)

  override fun unregisterReceiver(receiver: BroadcastReceiver?) {
    val guarded = receivers.firstOrNull { it.library === receiver }
    if (guarded == null) {
      super.unregisterReceiver(receiver)
      return
    }
    receivers.remove(guarded)
    super.unregisterReceiver(guarded)
  }

  // The library unregisters the receiver it registered, so the wrapper is kept against it.
  private fun guard(receiver: BroadcastReceiver?): BroadcastReceiver? =
    receiver?.let { GuardedReceiver(it).also { guarded -> receivers += guarded } }

  override fun bindService(service: Intent, conn: ServiceConnection, flags: Int): Boolean {
    connections += conn
    return super.bindService(service, conn, flags)
  }

  override fun unbindService(conn: ServiceConnection) {
    connections.remove(conn)
    super.unbindService(conn)
  }

  /** Unregister and unbind everything still held, each at most once. */
  fun release() {
    for (receiver in receivers.toSet()) runCatching { baseContext.unregisterReceiver(receiver) }
    for (conn in connections.toSet()) runCatching { baseContext.unbindService(conn) }
    receivers.clear()
    connections.clear()
  }
}

/**
 * Hands a broadcast to the library's receiver and drops it when that receiver throws. An error
 * escaping `onReceive` ends the process, so one malformed message from any app would close Veloq
 * mid lift.
 */
private class GuardedReceiver(val library: BroadcastReceiver) : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      library.onReceive(context, intent)
    } catch (e: RuntimeException) {
      Log.w(TAG, "dropped a broadcast the Garmin library could not read", e)
    }
  }
}
