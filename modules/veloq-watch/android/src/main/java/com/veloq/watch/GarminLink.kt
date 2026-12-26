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

  /** A sync message over [SYNC_MESSAGE_LIMIT_BYTES], refused before the library saw it. */
  const val TOO_LARGE = "tooLarge"
}

/**
 * Who holds the link open. The first hold opens it and the last released closes it, so a lift
 * ending does not close the link under a sync, nor a sync ending under the watch page.
 */
internal enum class LinkHold {
  /** A lift followed on the watch, which must go on with the phone locked. */
  LIFT,

  /** The Garmin watch page in Settings, open on screen. */
  PAGE,

  /** Sections going to the watch, which no screen holds and a JavaScript reload does not end. */
  SYNC,

  /**
   * Sections going to the watch from the background job with Veloq closed, which gives way to a
   * lift and to the open sync. Its own hold, so its release never ends the open sync's.
   */
  BACKGROUND,
}

/** Only a lift keeps the process in the foreground and posts the recording notification. */
internal fun startsService(hold: LinkHold): Boolean = hold == LinkHold.LIFT

/**
 * The most serialised bytes a sync message may take. The library takes up to 16,384 and sends a
 * message over that after reporting it too large, and a watch keeps about 8 KB waiting in all, so a
 * sync message stays well under both and the field can take two waiting.
 */
internal const val SYNC_MESSAGE_LIMIT_BYTES = 4_000

/** The kind of message the field sends to name the sections it holds. */
internal const val SECTION_ACKNOWLEDGEMENT = "held"

/** The kind of message the field sends to name the plan entries and settings it holds. */
internal const val DAYS_ACKNOWLEDGEMENT = "daysHeld"

/** The kinds of message from the watch that belong to the sync, which the engine reads. */
internal val SECTION_MESSAGE_KINDS = setOf(SECTION_ACKNOWLEDGEMENT, DAYS_ACKNOWLEDGEMENT)

/** The kind of message the field opens with, which names its role and starts a section sync. */
internal const val HELLO = "hello"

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
  /** [changed] hears each status the library reports for [device], true only for connected. */
  fun onDeviceEvents(device: WatchDevice, changed: (connected: Boolean) -> Unit)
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

// How long a watch has to say which of the fields it holds.
internal const val INFO_LIMIT_MS = 3_000L

// How long a device that did not answer waits before it is asked again.
internal const val LIFT_ASK_RETRY_MS = 30_000L

// The waits before opening again after Garmin Connect went away, doubling from the first.
internal const val RETRY_FIRST_MS = 1_000L
internal const val RETRY_MAX_MS = 60_000L

/**
 * The link's opening and recovery, with the library behind [GarminLibrary] and every call on the
 * one thread [scheduler] runs.
 *
 * The link is open while any [LinkHold] is held. A hold taken while another is held joins the link
 * as it is, for the apps already wanted, and only a lift reopens it for other apps. Sync messages
 * go in a lane of their own behind the lift's, and none starts while a lift is held. A sync message
 * is measured with [measure] and refused over [SYNC_MESSAGE_LIMIT_BYTES]. A message from the watch
 * of one of the [SECTION_MESSAGE_KINDS] goes to [sections] while one is set and to the listener, and
 * every other to the listener alone.
 *
 * A start for the apps already open or opening keeps that link and every send in it. Anything
 * else closes the library in full and opens it again. A start the library does not answer within
 * [START_LIMIT_MS] is opened once more, and a second miss reports the service failed. While the
 * link is wanted, every failure waiting can cure (a miss, a loss, a refusal other than Garmin
 * Connect missing or too old, a library that would not load) opens the library again after a wait
 * that grows with each failure, until it answers or a stop cancels it. An open link with no watch
 * reads the connected list again every [RETRY_MAX_MS]. The link never reads
 * connected without an open library.
 */
internal class GarminLink(
  private val openLibrary: () -> GarminLibrary,
  private val scheduler: LinkScheduler,
  private val log: (message: String, error: Throwable?) -> Unit,
  private val measure: (message: Map<String, Any?>) -> Int,
) {
  private val holds = mutableSetOf<LinkHold>()

  private val sends = SendQueue<Map<String, Any?>>(
    onUnsent = { message, result, detail -> reportUnsent(message, result, detail) },
    later = { delayMs, task -> scheduler.postDelayed(delayMs, task) },
    syncMayStart = { LinkHold.LIFT !in holds },
    transmit = ::transmit,
  )

  @Volatile
  var listener: WatchLinkListener? = null

  /** The engine's reader of section messages, which hears them with no JavaScript running. */
  @Volatile
  var sections: ((message: Map<String, Any?>) -> Unit)? = null

  /** The holds open now, readable from any thread. */
  @Volatile
  var held: Set<LinkHold> = emptySet()
    private set

  /** The id of the watch messages go to, readable from any thread. Null unless connected. */
  val watchId: String?
    get() = watch?.id?.toString()?.takeIf { state == WatchState.CONNECTED }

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
  // Devices whose answer never came. They are unknown rather than missing, and asked again later.
  private val silent = HashSet<Long>()

  // The id exactly as the caller gave it, so a start for the same app compares equal.
  private var app: String? = null
  @Volatile
  private var watch: WatchDevice? = null

  /** The device the lift was last followed on with its lift screen, taken back when it returns. */
  private var preferred: Long? = null

  // The device the sends still queued were meant for after it dropped, so they never go to another.
  private var boundTo: Long? = null

  // Each open question about the watch's fields, ended once by its answers, its limit or a drop.
  private val openInfo = mutableListOf<() -> Unit>()

  // Between a start and a stop, the link is wanted and recovers from a loss on its own.
  private var wanted = false

  // Starts the library missed in this round of opening, and whether the round follows a loss.
  private var missed = 0
  private var recovering = false
  private var retryWait = RETRY_FIRST_MS
  private var cancelLimit: (() -> Unit)? = null
  private var cancelRetry: (() -> Unit)? = null
  private var cancelRecheck: (() -> Unit)? = null
  private var cancelDue: (() -> Unit)? = null

  // The library's callbacks outlive a close. Each opening takes a new generation and a callback
  // from an older one is ignored.
  private var generation = 0

  val status: LinkStatus
    get() = linkStatus(state, reason, known)

  /**
   * Take [hold] on the link for the watch app [appId]. A hold that joins another keeps the link
   * and the app it is open for, unless it is a lift's, which reopens it for its own app when it
   * differs.
   */
  fun hold(hold: LinkHold, appId: String) {
    val joins = holds.any { it != hold } && hold != LinkHold.LIFT
    holds += hold
    held = holds.toSet()
    val wantedApp = app
    if (joins && wantedApp != null) start(wantedApp) else start(appId)
  }

  /** Release [hold]. The last hold released closes the link, and a hold not held changes nothing. */
  fun release(hold: LinkHold) {
    if (!holds.remove(hold)) return
    held = holds.toSet()
    if (holds.isEmpty()) {
      stop()
      return
    }
    // The retry event is the lift's and the page's, so it goes with the last of them.
    if (LinkHold.LIFT !in holds && LinkHold.PAGE !in holds) cancelRetryEvent()
    if (hold == LinkHold.LIFT) sends.resume()
  }

  /** Release the holds a JavaScript runtime takes, which a reload or a closed app ends. */
  fun releaseRuntimeHolds() {
    release(LinkHold.LIFT)
    release(LinkHold.PAGE)
  }

  /** Open the link for the id, or keep the one open or opening for it. */
  private fun start(appId: String) {
    val same = wanted && appId == app
    val up = state == WatchState.STARTING || state == WatchState.CONNECTED || state == WatchState.NO_WATCH
    if (same && up && garmin != null) return
    // A start for the same link while it recovers from a loss carries the recovery on.
    if (!same) {
      recovering = false
      retryWait = RETRY_FIRST_MS
    }
    app = appId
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

  private fun stop() {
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

  /**
   * Send [message] once the sends before it are answered, in [lane]. [done] gets a
   * [SendResult]. A sync message over
   * [SYNC_MESSAGE_LIMIT_BYTES] or that cannot be measured is refused before the library sees it.
   */
  fun send(
    message: Map<String, Any?>,
    lane: Lane = Lane.LIFT,
    done: (String) -> Unit,
  ) {
    if (lane == Lane.SYNC) {
      val bytes = try {
        measure(message)
      } catch (e: Exception) {
        log("a sync message could not be measured", e)
        done(SendResult.FAILED)
        return
      }
      if (bytes > SYNC_MESSAGE_LIMIT_BYTES) {
        log("a ${message["k"] ?: "unnamed"} sync message of $bytes bytes is over $SYNC_MESSAGE_LIMIT_BYTES", null)
        done(SendResult.TOO_LARGE)
        return
      }
    }
    if (sends.idle) boundTo = null
    sends.send(message, lane, done)
  }

  /**
   * Ask the watch which of [appIds] it holds. [done] gets the watch's name, what each answer said
   * and the ids that were never answered, because the watch dropped, the link closed or
   * [INFO_LIMIT_MS] passed. An id never answered reads not installed in the first map and is named
   * in the last, so a missed answer is not taken for a missing field.
   */
  fun info(
    appIds: List<String>,
    done: (String?, Map<String, Boolean>, Map<String, Int?>, Set<String>) -> Unit,
  ) {
    val sdk = garmin
    val to = watch
    val installed = LinkedHashMap<String, Boolean>()
    val versions = LinkedHashMap<String, Int?>()
    appIds.forEach { installed[it] = false; versions[it] = null }
    if (sdk == null || to == null || appIds.isEmpty()) {
      done(to?.name, installed, versions, emptySet())
      return
    }
    val waiting = LinkedHashSet(appIds)
    val unknown = LinkedHashSet<String>()
    var finished = false
    var cancelLimit: (() -> Unit)? = null
    val finish = object : () -> Unit {
      override fun invoke() {
        if (finished) return
        finished = true
        cancelLimit?.invoke()
        openInfo.remove(this)
        unknown += waiting
        done(to.name, installed, versions, unknown.toSet())
      }
    }
    openInfo += finish
    cancelLimit = scheduler.postDelayed(INFO_LIMIT_MS) { finish() }
    for (id in appIds) {
      try {
        sdk.appInfo(to, id) { present, version ->
          scheduler.post {
            if (finished || !waiting.remove(id)) return@post
            if (present) {
              installed[id] = true
              versions[id] = version
            }
            if (waiting.isEmpty()) finish()
          }
        }
      } catch (e: Exception) {
        log("the watch's apps could not be read", e)
        if (waiting.remove(id)) unknown += id
        if (waiting.isEmpty()) finish()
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

  /** The library is closed and reads unavailable for [why]. A wanted link tries again unless waiting cannot help. */
  private fun failed(why: String) {
    setState(WatchState.UNAVAILABLE, why)
    // Garmin Connect missing or too old does not pass by waiting. Anything else can.
    if (why != UnavailableReason.NOT_INSTALLED && why != UnavailableReason.NEEDS_UPDATE) scheduleRetry()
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
        sdk.onDeviceEvents(device) { connected ->
          scheduler.post { if (garmin === sdk) deviceChanged(sdk, device, connected) }
        }
      } catch (e: Exception) {
        log("no device events for a known watch", e)
      }
    }
    pick(sdk)
  }

  /**
   * No exchange outlives the connection it began on. When the followed watch reports anything but
   * connected, the library has dropped the listeners an answer would come to, so the send in flight
   * ends failed now, the queue keeps its quiet period from this moment, and every open question
   * about the watch's fields ends unknown. A message still waiting goes to the same watch when it
   * returns, and to none other.
   */
  private fun deviceChanged(sdk: GarminLibrary, device: WatchDevice, connected: Boolean) {
    if (!connected && device.id == watch?.id) {
      log("the watch dropped: ending what was in flight", null)
      if (!sends.idle) boundTo = device.id
      sends.abandon(SendResult.FAILED, "the watch dropped before it answered")
      settleInfo()
    }
    pick(sdk)
  }

  private fun settleInfo() {
    for (finish in openInfo.toList()) finish()
  }

  private fun pick(sdk: GarminLibrary) {
    choose(sdk)
    rearmRecheck(sdk)
  }

  /** An open link with no watch reads the connected list again on the slow tick, since a device event can be missed. */
  private fun rearmRecheck(sdk: GarminLibrary) {
    cancelRecheck?.invoke()
    cancelRecheck = null
    if (garmin !== sdk || state != WatchState.NO_WATCH) return
    cancelRecheck = scheduler.postDelayed(RETRY_MAX_MS) {
      cancelRecheck = null
      if (garmin === sdk) pick(sdk)
    }
  }

  private fun choose(sdk: GarminLibrary) {
    val app = app ?: return
    val connected = devices { sdk.connectedDevices() }
    known = devices { sdk.knownDevices() }.mapNotNull { it.name?.takeIf { name -> name.isNotBlank() } }
    // A device that went away is asked again when it connects.
    val ids = connected.map { it.id }.toSet()
    hasLift.keys.retainAll(ids)
    asked.retainAll(ids)
    silent.retainAll(ids)
    // The link stays put only on a device that is connected, not known to lack the lift screen and
    // not displaced by the device the lift was on, so a lone device is asked too.
    val current = connected.firstOrNull { it.id == watch?.id }
    val settled = current != null && hasLift[current.id] != false &&
      (preferred == null || preferred == current.id || preferred !in ids)
    if (!settled) {
      val unknown = connected.filter { it.id !in hasLift && it.id !in asked && it.id !in silent }
      for (device in unknown) askForLift(sdk, device, app)
      // Only a device still being asked holds the choice; one that never answered does not.
      if (connected.any { it.id in asked }) {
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
        silent -= device.id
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
    // A device that never answers must not hold the choice, and is not recorded as lacking the
    // screen: it is unknown, and asked again on the slow tick. A late answer still settles it.
    scheduler.postDelayed(LIFT_ASK_LIMIT_MS) {
      if (current == generation && garmin === sdk && device.id in asked) {
        asked -= device.id
        silent += device.id
        pick(sdk)
        scheduler.postDelayed(LIFT_ASK_RETRY_MS) {
          if (current == generation && garmin === sdk && device.id in silent) {
            silent -= device.id
            askForLift(sdk, device, app)
          }
        }
      }
    }
  }

  private fun receive(data: List<Any?>?, status: String) {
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
      val kind = message["k"] as? String
      if (kind == null || (kind !in SECTION_MESSAGE_KINDS && kind != HELLO)) {
        listener?.onMessage(message)
        continue
      }
      // The watch does not name itself, so the link adds which one sent it, which a sync is kept
      // by. A lift's own messages carry a weight under that key, so they go as they came.
      val named = message + ("w" to (watch?.id?.toString() ?: ""))
      // A section message goes to the engine while it reads them, so it is kept with no JavaScript
      // running, and to JavaScript as well, which sends the next batch once it is heard.
      if (kind in SECTION_MESSAGE_KINDS) sections?.invoke(named)
      listener?.onMessage(named)
    }
  }

  private fun transmit(token: Long, message: Map<String, Any?>) {
    val sdk = garmin
    val app = app
    val to = watch
    fun answer(result: String, detail: String = "", timedOut: Boolean = false) =
      sends.answer(token, result, detail, timedOut)
    when {
      sdk == null || app == null || state == WatchState.UNAVAILABLE ->
        answer(SendResult.UNAVAILABLE, "the link is unavailable")
      to == null -> answer(SendResult.NO_WATCH, "no watch is connected")
      boundTo != null && boundTo != to.id ->
        answer(SendResult.NO_WATCH, "the watch it was meant for is gone")
      else -> try {
        boundTo = null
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

  private fun reportUnsent(message: Map<String, Any?>, result: String, detail: String) {
    log("the ${message["k"] ?: "unnamed"} message ended $result: $detail", null)
  }

  /**
   * Close the library in full, whatever state it reached, and end every send with [why]. Every
   * callback from it is ignored from here on.
   */
  private fun shutDown(why: String) {
    generation++
    cancelLimit?.invoke()
    cancelLimit = null
    cancelRecheck?.invoke()
    cancelRecheck = null
    val sdk = garmin
    garmin = null
    watch = null
    boundTo = null
    settleInfo()
    hasLift.clear()
    asked.clear()
    silent.clear()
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
