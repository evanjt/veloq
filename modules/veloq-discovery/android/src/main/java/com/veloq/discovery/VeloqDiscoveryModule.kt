package com.veloq.discovery

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Announces one DNS-SD service at a time through Network Service Discovery. A
 * new announcement replaces the one before it. The system answers queries for
 * the service, so announcing holds no multicast socket.
 *
 * The engine answers the phone's private network names on a multicast socket
 * of its own while the link's listener is open, and many Wi-Fi drivers drop
 * multicast to an app that holds no multicast lock. So the lock is held for
 * as long as the app says the listener is open, and let go when it closes or
 * the module goes.
 */
class VeloqDiscoveryModule : Module() {
  private val lock = Any()
  private var registered: NsdManager.RegistrationListener? = null
  private var multicast: WifiManager.MulticastLock? = null

  override fun definition() = ModuleDefinition {
    Name("VeloqDiscovery")

    Function("advertise") { type: String, name: String, port: Int, txt: Map<String, String> ->
      advertise(type, name, port, txt)
    }

    Function("stop") {
      stop()
    }

    // The engine answers the private names itself on Android.
    Function("syncNames") { _: List<Map<String, String>> ->
    }

    // Android's refusal shows on the engine's send, which the engine reports.
    Function("registrationFailed") { ->
      false
    }

    Function("holdMulticast") { hold: Boolean ->
      holdMulticast(hold)
    }

    OnDestroy {
      stop()
      holdMulticast(false)
    }
  }

  /**
   * Hold the Wi-Fi multicast lock, or let it go. Holding twice is holding once.
   * A phone that refuses the lock leaves the names to the helper server.
   */
  private fun holdMulticast(hold: Boolean) {
    synchronized(lock) {
      val held = multicast
      if (!hold) {
        multicast = null
        if (held?.isHeld == true) held.release()
        return
      }
      if (held?.isHeld == true) return
      val wifi = appContext.reactContext?.applicationContext
        ?.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
      try {
        val made = wifi.createMulticastLock("veloq-link-names")
        made.setReferenceCounted(false)
        made.acquire()
        multicast = made
      } catch (_: RuntimeException) {
        multicast = null
      }
    }
  }

  private fun advertise(type: String, name: String, port: Int, txt: Map<String, String>) {
    val nsd = nsd() ?: return
    val info = NsdServiceInfo().apply {
      serviceName = name
      serviceType = type
      setPort(port)
      txt.forEach { (key, value) -> setAttribute(key, value) }
    }
    synchronized(lock) {
      unregister(nsd)
      val listener = Registration()
      registered = listener
      try {
        nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (_: RuntimeException) {
        registered = null
      }
    }
  }

  private fun stop() {
    val nsd = nsd() ?: return
    synchronized(lock) { unregister(nsd) }
  }

  private fun nsd(): NsdManager? =
    appContext.reactContext?.getSystemService(Context.NSD_SERVICE) as? NsdManager

  private fun unregister(nsd: NsdManager) {
    val listener = registered ?: return
    registered = null
    // A registration that already failed is not known to the manager, which
    // refuses to unregister it.
    try {
      nsd.unregisterService(listener)
    } catch (_: IllegalArgumentException) {
    }
  }

  private inner class Registration : NsdManager.RegistrationListener {
    override fun onServiceRegistered(info: NsdServiceInfo) {}

    override fun onRegistrationFailed(info: NsdServiceInfo, errorCode: Int) {
      synchronized(lock) { if (registered === this) registered = null }
    }

    override fun onServiceUnregistered(info: NsdServiceInfo) {}

    override fun onUnregistrationFailed(info: NsdServiceInfo, errorCode: Int) {}
  }
}
