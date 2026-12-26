package com.veloq.watch

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.util.concurrent.atomic.AtomicInteger

/** Garmin Connect, which every message to and from the watch passes through. */
internal const val GARMIN_CONNECT_PACKAGE = "com.garmin.android.apps.connectmobile"

/**
 * The one link to a Garmin watch in the process, through Garmin's companion library.
 *
 * The library takes everything Garmin Connect broadcasts on a receiver registered on the
 * application context, so the link hears the watch for as long as the process runs. The link is
 * open while a lift, the watch page or a section sync holds it, as [LinkHold], and the last hold
 * released closes it. While a lift holds it [WatchLinkService] holds the process in the
 * foreground, which is what keeps it running with the phone locked.
 *
 * Every call into the library happens on the main thread, and every state change too. The library
 * is started with no dialog of its own: with Garmin Connect missing or failing, the link reports
 * unavailable. The first connected watch is the one the link talks to. Opening, the limit on a
 * start and recovery after Garmin Connect goes away belong to [GarminLink].
 */
internal object WatchLink {
  private const val TAG = "VeloqWatch"

  private val main = Handler(Looper.getMainLooper())

  @Volatile
  private var application: Context? = null

  private val link = GarminLink(
    openLibrary = { ConnectIQLibrary(checkNotNull(application) { "the link was opened before a start" }) },
    scheduler = object : LinkScheduler {
      override fun post(task: () -> Unit) {
        main.post(task)
      }

      override fun postDelayed(delayMs: Long, task: () -> Unit): () -> Unit {
        val run = Runnable(task)
        main.postDelayed(run, delayMs)
        return { main.removeCallbacks(run) }
      }
    },
    log = { message, error -> if (error != null) Log.w(TAG, message, error) else Log.w(TAG, message) },
    measure = ::serialisedSize,
  )

  var listener: WatchLinkListener?
    get() = link.listener
    set(value) {
      link.listener = value
    }

  /** The engine's reader of section messages, which hears them with no JavaScript running. */
  var sections: ((message: Map<String, Any?>) -> Unit)?
    get() = link.sections
    set(value) {
      link.sections = value
    }

  // Releases asked for and not yet carried out on the main thread. A hold asked for meanwhile would
  // read the state of a link that may be about to close.
  private val stopsPending = AtomicInteger(0)

  fun installed(context: Context): Boolean = try {
    context.packageManager.getPackageInfo(GARMIN_CONNECT_PACKAGE, 0)
    true
  } catch (e: Exception) {
    false
  }

  /** The link's state. A link never started reads unavailable when Garmin Connect is missing. */
  fun state(context: Context): String = status(context).state

  /** The link's status. A link never started reads unavailable, not installed, when Garmin Connect is missing. */
  fun status(context: Context): LinkStatus =
    if (link.state == WatchState.STOPPED && !installed(context)) {
      linkStatus(WatchState.UNAVAILABLE, UnavailableReason.NOT_INSTALLED, emptyList())
    } else {
      link.status
    }

  /**
   * Take [hold] on the link for the watch app [appId], opening it or joining the one open. Answers
   * unavailable, and takes no hold, when Garmin Connect is missing.
   */
  fun hold(context: Context, hold: LinkHold, appId: String): String {
    val app = context.applicationContext
    if (!installed(app)) {
      main.post { link.notInstalled() }
      return WatchState.UNAVAILABLE
    }
    application = app
    main.post { link.hold(hold, appId) }
    return startAnswer(link.state, stopsPending.get())
  }

  /** The holds open now. */
  val held: Set<LinkHold>
    get() = link.held

  /** The id of the connected watch messages go to, as a message from it names it, or null. */
  val watchId: String?
    get() = link.watchId

  /** Send the listener one retry event after [delayMs], on the link's thread. Replaces any earlier. */
  fun askRetry(delayMs: Long) {
    main.post { link.askRetry(delayMs) }
  }

  fun cancelRetry() {
    main.post { link.cancelRetryEvent() }
  }

  /** Release [hold]. The link closes once no hold is left. */
  fun release(hold: LinkHold) = releaseOnMain { link.release(hold) }

  /** Release the lift's and the page's holds, which a JavaScript runtime takes and loses on a reload. */
  fun releaseRuntimeHolds() = releaseOnMain { link.releaseRuntimeHolds() }

  private fun releaseOnMain(task: () -> Unit) {
    stopsPending.incrementAndGet()
    main.post {
      stopsPending.decrementAndGet()
      task()
    }
  }

  /**
   * The name of the connected watch, or null, and for each of [appIds] whether that watch has the
   * app installed and the version it holds, null when it is not installed or the library gave none.
   * Every app reads false while no watch is connected. [done] is called once, on the main thread.
   */
  fun info(
    appIds: List<String>,
    done: (String?, Map<String, Boolean>, Map<String, Int?>, Set<String>) -> Unit,
  ) {
    main.post { link.info(appIds, done) }
  }

  /** Open the watch app [appId]'s page in the Connect IQ store. False when it could not open. */
  fun openStore(appId: String): Boolean = link.openStore(appId)

  /** Send [message] once the sends before it are answered. [done] gets a [SendResult]. */
  fun send(message: Map<String, Any?>, done: (String) -> Unit) {
    main.post { link.send(message, Lane.LIFT, done) }
  }

  /**
   * Send a section sync [message] to the watch app alone, behind every lift message and never while
   * a lift holds the link. [done] gets a [SendResult], [SendResult.TOO_LARGE] for one over
   * [SYNC_MESSAGE_LIMIT_BYTES].
   */
  fun sendSync(message: Map<String, Any?>, done: (String) -> Unit) {
    main.post { link.send(message, Lane.SYNC, done) }
  }
}
