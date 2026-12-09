package com.veloq.discovery

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Announces one DNS-SD service at a time through Network Service Discovery. A
 * new announcement replaces the one before it. The system answers queries for
 * the app, so no multicast socket is held here and no multicast lock is needed.
 */
class VeloqDiscoveryModule : Module() {
  private val lock = Any()
  private var registered: NsdManager.RegistrationListener? = null

  override fun definition() = ModuleDefinition {
    Name("VeloqDiscovery")

    Function("advertise") { type: String, name: String, port: Int, txt: Map<String, String> ->
      advertise(type, name, port, txt)
    }

    Function("stop") {
      stop()
    }

    OnDestroy {
      stop()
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
