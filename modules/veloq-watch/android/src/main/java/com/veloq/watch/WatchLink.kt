package com.veloq.watch

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.garmin.android.connectiq.ConnectIQ
import com.garmin.android.connectiq.IQApp
import com.garmin.android.connectiq.IQDevice

/** Garmin Connect, which every message to and from the watch passes through. */
internal const val GARMIN_CONNECT_PACKAGE = "com.garmin.android.apps.connectmobile"

// A send Garmin Connect never answers would hold every send behind it.
private const val SEND_TIMEOUT_MS = 15_000L

/** The link's states, as the bridge names them. */
internal object WatchState {
  const val UNAVAILABLE = "unavailable"
  const val STOPPED = "stopped"
  const val STARTING = "starting"
  const val NO_WATCH = "noWatch"
  const val CONNECTED = "connected"
}

/** What a send ended with, as the bridge names it. */
internal object SendResult {
  const val SENT = "sent"
  const val FAILED = "failed"
  const val NO_WATCH = "noWatch"
  const val UNAVAILABLE = "unavailable"
}

/** Where the link reports what it hears. */
internal interface WatchLinkListener {
  fun onMessage(message: Map<String, Any?>)
  fun onState(state: String)
}

/**
 * The one link to a Garmin watch in the process, through Garmin's companion library.
 *
 * The library takes everything Garmin Connect broadcasts on a receiver registered on the
 * application context, so the link hears the watch for as long as the process runs. While the link
 * is started [WatchLinkService] holds the process in the foreground, which is what keeps it running
 * with the phone locked.
 *
 * Every call into the library happens on the main thread, and every state change too. The library
 * is started with no dialog of its own: with Garmin Connect missing or failing, the link reports
 * unavailable and does nothing else. The first connected watch is the one the link talks to.
 *
 * A second watch app can ride the link: every message goes to it too, through a queue of its own,
 * and it is never listened to. Its absence, or a send to it that fails, changes nothing for the
 * first app.
 */
internal object WatchLink {
  private const val TAG = "VeloqWatch"

  private val main = Handler(Looper.getMainLooper())
  private val sends = FanOutSend<Map<String, Any?>>(
    { token, message -> transmit(token, message, companion = false) },
    { token, message -> transmit(token, message, companion = true) },
  )

  @Volatile
  var listener: WatchLinkListener? = null

  @Volatile
  private var state = WatchState.STOPPED

  private var context: Context? = null
  private var garmin: ConnectIQ? = null
  private var app: IQApp? = null
  private var companion: IQApp? = null
  private var watch: IQDevice? = null

  // The library is one instance per process, and its callbacks outlive a stop. Each start takes a
  // new generation and a callback from an older one is ignored.
  private var generation = 0

  fun installed(context: Context): Boolean = try {
    context.packageManager.getPackageInfo(GARMIN_CONNECT_PACKAGE, 0)
    true
  } catch (e: Exception) {
    false
  }

  /** The link's state. A link never started reads unavailable when Garmin Connect is missing. */
  fun state(context: Context): String =
    if (state == WatchState.STOPPED && !installed(context)) WatchState.UNAVAILABLE else state

  /**
   * Start the link for the watch app [appId], or keep the one already started for it. Messages go
   * to [companionAppId] as well when one is given.
   */
  fun start(context: Context, appId: String, companionAppId: String? = null): String {
    val application = context.applicationContext
    if (!installed(application)) {
      main.post { if (garmin == null) setState(WatchState.UNAVAILABLE) }
      return WatchState.UNAVAILABLE
    }
    main.post { open(application, appId, companionAppId) }
    return if (state == WatchState.CONNECTED || state == WatchState.NO_WATCH) state else WatchState.STARTING
  }

  fun stop() {
    main.post { close() }
  }

  /** Send [message] once the sends before it are answered. [done] gets a [SendResult]. */
  fun send(message: Map<String, Any?>, done: (String) -> Unit) {
    main.post { sends.send(message, done) }
  }

  private fun open(application: Context, appId: String, companionAppId: String?) {
    if (garmin != null && app?.applicationId == appId && companion?.applicationId == companionAppId) return
    shutDown()
    val current = ++generation
    context = application
    app = IQApp(appId)
    companion = companionAppId?.let { IQApp(it) }
    setState(WatchState.STARTING)
    val sdk = try {
      ConnectIQ.getInstance(application, ConnectIQ.IQConnectType.WIRELESS)
    } catch (e: Exception) {
      Log.w(TAG, "the Garmin library would not load", e)
      unavailable()
      return
    }
    garmin = sdk
    val callbacks = object : ConnectIQ.ConnectIQListener {
      override fun onSdkReady() {
        main.post { if (current == generation) ready(sdk) }
      }

      override fun onInitializeError(status: ConnectIQ.IQSdkErrorStatus?) {
        main.post {
          if (current != generation) return@post
          Log.w(TAG, "Garmin Connect refused the link: $status")
          garmin = null
          unavailable()
        }
      }

      override fun onSdkShutDown() {
        main.post {
          if (current != generation) return@post
          garmin = null
          unavailable()
        }
      }
    }
    try {
      sdk.initialize(application, false, callbacks)
    } catch (e: Exception) {
      Log.w(TAG, "the Garmin library failed to start", e)
      garmin = null
      unavailable()
    }
  }

  private fun ready(sdk: ConnectIQ) {
    // Every watch Garmin Connect knows, so one that connects later is heard as it does.
    for (device in devices { sdk.knownDevices }) {
      try {
        sdk.registerForDeviceEvents(device) { _, _ -> main.post { if (garmin === sdk) pick(sdk) } }
      } catch (e: Exception) {
        Log.w(TAG, "no device events for a known watch", e)
      }
    }
    pick(sdk)
  }

  /** Talk to the first connected watch, or to none. */
  private fun pick(sdk: ConnectIQ) {
    val app = app ?: return
    val next = devices { sdk.connectedDevices }.firstOrNull()
    if (next?.deviceIdentifier != watch?.deviceIdentifier) {
      watch?.let { runCatching { sdk.unregisterForApplicationEvents(it, app) } }
      watch = next
      if (next != null) {
        try {
          sdk.registerForAppEvents(next, app) { _, _, data, status ->
            main.post { if (garmin === sdk) receive(data, status) }
          }
        } catch (e: Exception) {
          Log.w(TAG, "no app events from the watch", e)
          watch = null
        }
      }
    }
    setState(if (watch != null) WatchState.CONNECTED else WatchState.NO_WATCH)
  }

  private fun receive(data: List<Any?>?, status: ConnectIQ.IQMessageStatus?) {
    if (status != ConnectIQ.IQMessageStatus.SUCCESS) {
      Log.w(TAG, "a message from the watch did not arrive whole: $status")
      return
    }
    for (item in data.orEmpty()) {
      @Suppress("UNCHECKED_CAST")
      val message = WatchValues.fromWatch(item) as? Map<String, Any?>
      if (message == null) {
        Log.w(TAG, "the watch sent a message that is not a dictionary")
        continue
      }
      listener?.onMessage(message)
    }
  }

  private fun transmit(token: Long, message: Map<String, Any?>, companion: Boolean) {
    val sdk = garmin
    val app = if (companion) this.companion else app
    val to = watch
    fun answer(result: String) = if (companion) sends.answerSecond(token, result) else sends.answerFirst(token, result)
    when {
      sdk == null || app == null || state == WatchState.UNAVAILABLE -> answer(SendResult.UNAVAILABLE)
      to == null -> answer(SendResult.NO_WATCH)
      else -> try {
        main.postDelayed({ answer(SendResult.FAILED) }, SEND_TIMEOUT_MS)
        sdk.sendMessage(to, app, message) { _, _, status ->
          main.post {
            if (status != ConnectIQ.IQMessageStatus.SUCCESS) Log.w(TAG, "the watch did not take a message: $status")
            answer(if (status == ConnectIQ.IQMessageStatus.SUCCESS) SendResult.SENT else SendResult.FAILED)
          }
        }
      } catch (e: Exception) {
        Log.w(TAG, "a send to the watch failed", e)
        answer(SendResult.FAILED)
      }
    }
  }

  private fun close() {
    shutDown()
    setState(WatchState.STOPPED)
  }

  private fun shutDown() {
    generation++
    val sdk = garmin
    garmin = null
    watch = null
    if (sdk != null) {
      runCatching { sdk.unregisterAllForEvents() }
      context?.let { application -> runCatching { sdk.shutdown(application) } }
    }
    sends.clear(SendResult.UNAVAILABLE)
  }

  private fun unavailable() {
    watch = null
    sends.clear(SendResult.UNAVAILABLE)
    setState(WatchState.UNAVAILABLE)
  }

  private fun devices(read: () -> List<IQDevice>?): List<IQDevice> = try {
    read().orEmpty()
  } catch (e: Exception) {
    Log.w(TAG, "Garmin Connect did not list its watches", e)
    emptyList()
  }

  private fun setState(next: String) {
    if (next == state) return
    state = next
    listener?.onState(next)
  }
}
