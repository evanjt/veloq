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
 * application context, so the link hears the watch for as long as the process runs. While the link
 * is started [WatchLinkService] holds the process in the foreground, which is what keeps it running
 * with the phone locked.
 *
 * Every call into the library happens on the main thread, and every state change too. The library
 * is started with no dialog of its own: with Garmin Connect missing or failing, the link reports
 * unavailable. The first connected watch is the one the link talks to. Opening, the limit on a
 * start and recovery after Garmin Connect goes away belong to [GarminLink].
 *
 * A second watch app can ride the link: every message goes to it too, through a queue of its own,
 * and what it says is passed on marked as the sets screen's, on the watch chosen for the first app.
 * Its absence, or a send to it that fails, changes nothing for the first app.
 */
internal object WatchLink {
  private const val TAG = "VeloqWatch"

  // A message with this key set to this value is for the sets screen alone, which is the second app.
  private const val SETS_SCREEN_KEY = "to"
  private const val SETS_SCREEN = "list"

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
  )

  var listener: WatchLinkListener?
    get() = link.listener
    set(value) {
      link.listener = value
    }

  // Stops asked for and not yet carried out on the main thread. A start asked for meanwhile would
  // read the state of the link that is about to close.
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
   * Start the link for the watch app [appId], or keep the one open or opening for the same two ids.
   * Messages go to [companionAppId] as well when one is given.
   */
  fun start(context: Context, appId: String, companionAppId: String? = null): String {
    val app = context.applicationContext
    if (!installed(app)) {
      main.post { link.notInstalled() }
      return WatchState.UNAVAILABLE
    }
    application = app
    main.post { link.start(appId, companionAppId) }
    return startAnswer(link.state, stopsPending.get())
  }

  /** Send the listener one retry event after [delayMs], on the link's thread. Replaces any earlier. */
  fun askRetry(delayMs: Long) {
    main.post { link.askRetry(delayMs) }
  }

  fun cancelRetry() {
    main.post { link.cancelRetryEvent() }
  }

  fun stop() {
    stopsPending.incrementAndGet()
    main.post {
      stopsPending.decrementAndGet()
      link.stop()
    }
  }

  /**
   * The name of the connected watch, or null, and for each of [appIds] whether that watch has the
   * app installed and the version it holds, null when it is not installed or the library gave none.
   * Every app reads false while no watch is connected. [done] is called once, on the main thread.
   */
  fun info(appIds: List<String>, done: (String?, Map<String, Boolean>, Map<String, Int?>) -> Unit) {
    main.post { link.info(appIds, done) }
  }

  /** Open the watch app [appId]'s page in the Connect IQ store. False when it could not open. */
  fun openStore(appId: String): Boolean = link.openStore(appId)

  /** Send [message] once the sends before it are answered. [done] gets a [SendResult]. */
  fun send(message: Map<String, Any?>, done: (String) -> Unit) {
    val to = if (message[SETS_SCREEN_KEY] == SETS_SCREEN) Address.SECOND else Address.BOTH
    main.post { link.send(message, to, done) }
  }
}
