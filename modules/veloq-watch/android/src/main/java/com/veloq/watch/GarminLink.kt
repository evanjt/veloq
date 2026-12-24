package com.veloq.watch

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

  /** A message for the sets screen that a newer plan made pointless before it went. */
  const val REPLACED = "replaced"
}

/** Where the link reports what it hears. */
internal interface WatchLinkListener {
  fun onMessage(message: Map<String, Any?>)
  fun onState(status: LinkStatus)

  /** The wait asked for with [GarminLink.askRetry] is up. */
  fun onRetryDue()
}

/** A watch as Garmin Connect lists it. */
internal data class WatchDevice(val id: Long, val name: String?)

/** The library's name for a message that arrived or was taken whole. */
internal const val MESSAGE_SUCCESS = "SUCCESS"

/** Where the link's work runs: one thread, in the order posted. */
internal interface LinkScheduler {
  fun post(task: () -> Unit)

  /** Run [task] after [delayMs]. The answer cancels it, and does nothing once it has run. */
  fun postDelayed(delayMs: Long, task: () -> Unit): () -> Unit
}

/** What Garmin's library says about its own start. Called on any thread. */
internal interface LibraryEvents {
  fun onReady()
  fun onInitializeError(errorName: String?)
  fun onShutDown()
}

/**
 * One opening of Garmin's companion library. [initialize] starts it and [close] releases all of
 * it, whatever state it reached: a bind that has not answered, every receiver, every listener. Any
 * other call may throw, and callbacks come on any thread.
 */
internal interface GarminLibrary {
  fun initialize(events: LibraryEvents)
  fun close()
  fun knownDevices(): List<WatchDevice>
  fun connectedDevices(): List<WatchDevice>
  fun onDeviceEvents(device: WatchDevice, changed: () -> Unit)
  fun onAppEvents(device: WatchDevice, appId: String, heard: (data: List<Any?>?, status: String) -> Unit)
  fun offAppEvents(device: WatchDevice, appId: String)
  fun send(device: WatchDevice, appId: String, message: Map<String, Any?>, answered: (status: String) -> Unit)
  fun appInfo(device: WatchDevice, appId: String, answered: (installed: Boolean, version: Int?) -> Unit)
  fun openStore(appId: String)
}

// A send Garmin Connect never answers would hold every send behind it.
internal const val SEND_TIMEOUT_MS = 15_000L

// How long the library has to answer a start. Only its callbacks end starting, and a bind Garmin
// Connect never answers sends none.
internal const val START_LIMIT_MS = 10_000L

// How long a connected device has to say whether it has the lift screen.
internal const val LIFT_ASK_LIMIT_MS = 3_000L

// The waits before opening again after Garmin Connect went away, doubling from the first.
internal const val RETRY_FIRST_MS = 1_000L
internal const val RETRY_MAX_MS = 60_000L

/**
 * The link's opening and recovery, with the library behind [GarminLibrary] and every call on the
 * one thread [scheduler] runs.
 *
 * A start for the apps already open or opening keeps that link and every send in it. Anything
 * else closes the library in full and opens it again. A start the library does not answer within
 * [START_LIMIT_MS] is opened once more, and a second miss reports the service failed. When Garmin
 * Connect goes away while the link is wanted, the library is closed and opened again after a wait
 * that grows with each failure, until it answers or a stop cancels it. The link never reads
 * connected without an open library.
 */
internal class GarminLink(
  private val openLibrary: () -> GarminLibrary,
  private val scheduler: LinkScheduler,
  private val log: (message: String, error: Throwable?) -> Unit,
) {
  private val sends = FanOutSend<Map<String, Any?>>(
    { token, message -> transmit(token, message, companion = false) },
    { token, message -> transmit(token, message, companion = true) },
    { companion, message, result, detail -> reportUnsent(companion, message, result, detail) },
    { delayMs, task -> scheduler.postDelayed(delayMs, task) },
    ::olderSetsMessages,
  )

  @Volatile
  var listener: WatchLinkListener? = null

  @Volatile
  var state = WatchState.STOPPED
    private set

  @Volatile
  private var reason: String? = null

  @Volatile
  private var known: List<String> = emptyList()

  @Volatile
  private var garmin: GarminLibrary? = null

  // Which connected devices have the lift screen, as far as they have answered this opening.
  private val hasLift = HashMap<Long, Boolean>()
  private val asked = HashSet<Long>()

  // The two ids exactly as the caller gave them, so a start for the same apps compares equal.
  private var app: String? = null
  private var companion: String? = null
  private var watch: WatchDevice? = null

  /** The device the lift was last followed on with its lift screen, taken back when it returns. */
  private var preferred: Long? = null

  // Between a start and a stop, the link is wanted and recovers from a loss on its own.
  private var wanted = false

  // Starts the library missed in this round of opening, and whether the round follows a loss.
  private var missed = 0
  private var recovering = false
  private var retryWait = RETRY_FIRST_MS
  private var cancelLimit: (() -> Unit)? = null
  private var cancelRetry: (() -> Unit)? = null
  private var cancelDue: (() -> Unit)? = null

  // The library's callbacks outlive a close. Each opening takes a new generation and a callback
  // from an older one is ignored.
  private var generation = 0

  val status: LinkStatus
    get() = linkStatus(state, reason, known)

  /**
   * Start the link for the watch app [appId], or keep the one open or opening for the same two
   * ids. Messages go to [companionAppId] as well when one is given.
   */
  fun start(appId: String, companionAppId: String?) {
    val same = wanted && appId == app && companionAppId == companion
    val up = state == WatchState.STARTING || state == WatchState.CONNECTED || state == WatchState.NO_WATCH
    if (same && up && garmin != null) return
    // A start for the same link while it recovers from a loss carries the recovery on.
    if (!same) {
      recovering = false
      retryWait = RETRY_FIRST_MS
    }
    app = appId
    companion = companionAppId
    wanted = true
    missed = 0
    open()
  }

  /**
   * Tell the listener once, after [delayMs], that a wait is up. This runs on the link's own thread,
   * so it fires with the phone locked while the service holds the process. Asking again replaces
   * the wait, and a stop cancels it.
   */
  fun askRetry(delayMs: Long) {
    cancelRetryEvent()
    cancelDue = scheduler.postDelayed(delayMs) {
      cancelDue = null
      listener?.onRetryDue()
    }
  }

  fun cancelRetryEvent() {
    cancelDue?.invoke()
    cancelDue = null
  }

  fun stop() {
    wanted = false
    recovering = false
    cancelRetryEvent()
    cancelRetry()
    shutDown("the link was stopped")
    setState(WatchState.STOPPED)
  }

  /** Garmin Connect is missing. A link with nothing open reads so and stops trying. */
  fun notInstalled() {
    if (garmin != null) return
    wanted = false
    recovering = false
    cancelRetry()
    setState(WatchState.UNAVAILABLE, UnavailableReason.NOT_INSTALLED)
  }

  /** Send [message] to [to] once the sends before it are answered. [done] gets a [SendResult]. */
  fun send(message: Map<String, Any?>, to: Address = Address.BOTH, done: (String) -> Unit) =
    sends.send(message, to, done)

  fun info(appIds: List<String>, done: (String?, Map<String, Boolean>, Map<String, Int?>) -> Unit) {
    val sdk = garmin
    val to = watch
    val installed = LinkedHashMap<String, Boolean>()
    val versions = LinkedHashMap<String, Int?>()
    appIds.forEach { installed[it] = false; versions[it] = null }
    if (sdk == null || to == null || appIds.isEmpty()) {
      done(to?.name, installed, versions)
      return
    }
    var waiting = appIds.size
    fun answered() {
      waiting -= 1
      if (waiting == 0) done(to.name, installed, versions)
    }
    for (id in appIds) {
      try {
        sdk.appInfo(to, id) { present, version ->
          scheduler.post {
            if (present) {
              installed[id] = true
              versions[id] = version
            }
            answered()
          }
        }
      } catch (e: Exception) {
        log("the watch's apps could not be read", e)
        answered()
      }
    }
  }

  fun openStore(appId: String): Boolean {
    val sdk = garmin ?: return false
    return try {
      sdk.openStore(appId)
      true
    } catch (e: Exception) {
      log("the store would not open", e)
      false
    }
  }

  /** Close whatever is open and open the library again, giving it [START_LIMIT_MS] to answer. */
  private fun open() {
    cancelRetry()
    shutDown("the link was opened again")
    val current = generation
    setState(WatchState.STARTING)
    val sdk = try {
      openLibrary()
    } catch (e: Exception) {
      log("the Garmin library would not load", e)
      failed(UnavailableReason.FAILED)
      return
    }
    garmin = sdk
    cancelLimit = scheduler.postDelayed(START_LIMIT_MS) { if (current == generation) missedStart() }
    try {
      sdk.initialize(object : LibraryEvents {
        override fun onReady() {
          scheduler.post { if (current == generation) ready(sdk) }
        }

        override fun onInitializeError(errorName: String?) {
          scheduler.post {
            if (current != generation) return@post
            log("Garmin Connect refused the link: $errorName", null)
            shutDown(UnavailableReason.FAILED)
            failed(unavailableReason(errorName))
          }
        }

        override fun onShutDown() {
          scheduler.post { if (current == generation) lost() }
        }
      })
    } catch (e: Exception) {
      log("the Garmin library failed to start", e)
      shutDown(UnavailableReason.FAILED)
      failed(UnavailableReason.FAILED)
    }
  }

  private fun missedStart() {
    cancelLimit = null
    missed += 1
    log("Garmin Connect did not answer a start within $START_LIMIT_MS ms, miss $missed", null)
    if (missed < 2) {
      open()
    } else {
      shutDown(UnavailableReason.FAILED)
      failed(UnavailableReason.FAILED)
    }
  }

  /** Garmin Connect went away under an open link: close in full, and open again while wanted. */
  private fun lost() {
    log("lost the link: Garmin Connect shut the library down", null)
    shutDown(UnavailableReason.FAILED)
    setState(WatchState.UNAVAILABLE, UnavailableReason.FAILED)
    recovering = true
    missed = 0
    scheduleRetry()
  }

  /** The library is closed and reads unavailable for [why]. A link recovering from a loss tries again. */
  private fun failed(why: String) {
    setState(WatchState.UNAVAILABLE, why)
    if (recovering) scheduleRetry()
  }

  private fun scheduleRetry() {
    if (!wanted) return
    cancelRetry()
    val wait = retryWait
    retryWait = minOf(retryWait * 2, RETRY_MAX_MS)
    log("opening the link again in $wait ms", null)
    cancelRetry = scheduler.postDelayed(wait) {
      cancelRetry = null
      if (!wanted) return@postDelayed
      missed = 0
      open()
    }
  }

  private fun cancelRetry() {
    cancelRetry?.invoke()
    cancelRetry = null
  }

  private fun ready(sdk: GarminLibrary) {
    cancelLimit?.invoke()
    cancelLimit = null
    missed = 0
    if (recovering) log("recovered the link after Garmin Connect came back", null)
    recovering = false
    retryWait = RETRY_FIRST_MS
    for (device in devices { sdk.knownDevices() }) {
      try {
        sdk.onDeviceEvents(device) { scheduler.post { if (garmin === sdk) pick(sdk) } }
      } catch (e: Exception) {
        log("no device events for a known watch", e)
      }
    }
    pick(sdk)
  }

  private fun pick(sdk: GarminLibrary) {
    val app = app ?: return
    val connected = devices { sdk.connectedDevices() }
    known = devices { sdk.knownDevices() }.mapNotNull { it.name?.takeIf { name -> name.isNotBlank() } }
    // A device that went away is asked again when it connects.
    val ids = connected.map { it.id }.toSet()
    hasLift.keys.retainAll(ids)
    asked.retainAll(ids)
    // The link stays put only on a device that is connected, not known to lack the lift screen and
    // not displaced by the device the lift was on, so a lone device is asked too.
    val current = connected.firstOrNull { it.id == watch?.id }
    val settled = current != null && hasLift[current.id] != false &&
      (preferred == null || preferred == current.id || preferred !in ids)
    if (!settled) {
      val unknown = connected.filter { it.id !in hasLift && it.id !in asked }
      for (device in unknown) askForLift(sdk, device, app)
      if (connected.any { it.id !in hasLift }) {
        if (watch == null) setState(WatchState.NO_WATCH)
        return
      }
    }
    val choice = chooseWatch(connected, watch, hasLift, preferred)
    if (choice.liftMissing && connected.size > 1) log("no connected device has the lift screen", null)
    val next = choice.device
    if (next?.id != watch?.id) {
      watch?.let { old ->
        runCatching { sdk.offAppEvents(old, app) }
        companion?.let { second -> runCatching { sdk.offAppEvents(old, second) } }
      }
      val moved = watch != null && next != null
      watch = next
      if (next != null && !choice.liftMissing) preferred = next.id
      // A lift that moves between devices reads as the link dropping and coming back, so the
      // phone joins and reads the new device again.
      if (moved) setState(WatchState.NO_WATCH)
      if (next != null) {
        try {
          sdk.onAppEvents(next, app) { data, status ->
            scheduler.post { if (garmin === sdk) receive(data, status) }
          }
        } catch (e: Exception) {
          log("no app events from the watch", e)
          watch = null
        }
        val second = companion
        if (watch != null && second != null) {
          try {
            sdk.onAppEvents(next, second) { data, status ->
              scheduler.post { if (garmin === sdk) receive(data, status, setsScreen = true) }
            }
          } catch (e: Exception) {
            log("no app events from the sets screen", e)
          }
        }
      }
    }
    setState(if (watch != null) WatchState.CONNECTED else WatchState.NO_WATCH)
  }

  private fun askForLift(sdk: GarminLibrary, device: WatchDevice, app: String) {
    asked += device.id
    val current = generation
    fun settle(present: Boolean) {
      scheduler.post {
        if (current != generation || garmin !== sdk) return@post
        asked -= device.id
        hasLift[device.id] = present
        pick(sdk)
      }
    }
    try {
      sdk.appInfo(device, app) { present, _ -> settle(present) }
    } catch (e: Exception) {
      log("a device's apps could not be read", e)
      settle(false)
    }
    // A device that never answers must not hold the choice.
    scheduler.postDelayed(LIFT_ASK_LIMIT_MS) {
      if (current == generation && garmin === sdk && device.id in asked) {
        asked -= device.id
        hasLift[device.id] = false
        pick(sdk)
      }
    }
  }

  private fun receive(data: List<Any?>?, status: String, setsScreen: Boolean = false) {
    if (status != MESSAGE_SUCCESS) {
      log("a message from the watch did not arrive whole: $status", null)
      return
    }
    for (item in data.orEmpty()) {
      @Suppress("UNCHECKED_CAST")
      val message = WatchValues.fromWatch(item) as? Map<String, Any?>
      if (message == null) {
        log("the watch sent a message that is not a dictionary", null)
        continue
      }
      listener?.onMessage(if (setsScreen) WatchValues.fromSetsScreen(message) else message)
    }
  }

  private fun transmit(token: Long, message: Map<String, Any?>, companion: Boolean) {
    val sdk = garmin
    val app = if (companion) this.companion else app
    val to = watch
    fun answer(result: String, detail: String = "", timedOut: Boolean = false) =
      if (companion) sends.answerSecond(token, result, detail, timedOut)
      else sends.answerFirst(token, result, detail, timedOut)
    when {
      sdk == null || app == null || state == WatchState.UNAVAILABLE ->
        answer(SendResult.UNAVAILABLE, "the link is unavailable")
      to == null -> answer(SendResult.NO_WATCH, "no watch is connected")
      else -> try {
        scheduler.postDelayed(SEND_TIMEOUT_MS) {
          answer(SendResult.FAILED, "the watch did not answer within $SEND_TIMEOUT_MS ms", timedOut = true)
        }
        sdk.send(to, app, message) { status ->
          scheduler.post {
            if (status == MESSAGE_SUCCESS) answer(SendResult.SENT)
            else answer(SendResult.FAILED, "the watch did not take it: $status")
          }
        }
      } catch (e: Exception) {
        log("a send to the watch threw", e)
        answer(SendResult.FAILED, "the send threw ${e.javaClass.simpleName}")
      }
    }
  }

  private fun reportUnsent(companion: Boolean, message: Map<String, Any?>, result: String, detail: String) {
    val app = if (companion) "companion" else "first"
    log("the $app app's ${message["k"] ?: "unnamed"} message ended $result: $detail", null)
  }

  /**
   * Close the library in full, whatever state it reached, and end every send with [why]. Every
   * callback from it is ignored from here on.
   */
  private fun shutDown(why: String) {
    generation++
    cancelLimit?.invoke()
    cancelLimit = null
    val sdk = garmin
    garmin = null
    watch = null
    hasLift.clear()
    asked.clear()
    preferred = null
    if (sdk != null) {
      try {
        sdk.close()
      } catch (e: Exception) {
        log("the Garmin library did not close cleanly", e)
      }
    }
    sends.clear(SendResult.UNAVAILABLE, why)
  }

  private fun devices(read: () -> List<WatchDevice>?): List<WatchDevice> = try {
    read().orEmpty()
  } catch (e: Exception) {
    log("Garmin Connect did not list its watches", e)
    emptyList()
  }

  private fun setState(next: String, why: String? = null) {
    val before = linkStatus(state, reason, known)
    state = next
    reason = if (next == WatchState.UNAVAILABLE) why else null
    val after = linkStatus(state, reason, known)
    if (after != before) listener?.onState(after)
  }
}

/**
 * What a start answers at once, from the link's [state] and the [stopsPending] still queued. A
 * link about to close is not one a new start can lean on, so it answers starting.
 */
internal fun startAnswer(state: String, stopsPending: Int): String =
  if (stopsPending == 0 && (state == WatchState.CONNECTED || state == WatchState.NO_WATCH)) state
  else WatchState.STARTING
