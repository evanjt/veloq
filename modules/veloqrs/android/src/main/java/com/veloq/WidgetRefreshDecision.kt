package com.veloq

import android.os.Build
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.OneTimeWorkRequest
import androidx.work.OutOfQuotaPolicy
import org.json.JSONObject

/** Decisions shared by a tap, the timer and the worker that answers them. */
internal object WidgetRefreshDecision {
  /**
   * The timer runs while an athlete is signed in and a widget is placed to show the result. Null
   * cancels it. KEEP leaves a running schedule alone, so asking again never resets its clock.
   */
  fun periodic(signedIn: Boolean, placed: Int): ExistingPeriodicWorkPolicy? =
    if (signedIn && placed > 0) ExistingPeriodicWorkPolicy.KEEP else null

  /**
   * A tap is an athlete waiting on the widget, so it is expedited where the OS grants that
   * (Android 12 and later; below, an expedited request is a foreground service). Plain work
   * waits on the app's standby bucket, which for an app that has not been opened is hours, and
   * the tap then appears to do nothing until the app is opened. Past its quota it still runs, as
   * plain work.
   */
  fun tapRequest(sdk: Int = Build.VERSION.SDK_INT): OneTimeWorkRequest {
    val request = OneTimeWorkRequest.Builder(NativeWidgetRefreshWorker::class.java)
    if (sdk >= Build.VERSION_CODES.S) {
      request.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
    }
    return request.build()
  }

  /**
   * Whether a tap queues a run. A signed-in athlete always has one, a Garmin-only one has one
   * when a Garmin key is held to check with and the engine wants the check (the run does nothing
   * with it off), and a files library has nothing to fetch.
   */
  fun canQueue(
    credential: PushCredential.Stored,
    busy: Boolean,
    garminKeyHeld: Boolean,
    garminCheckWanted: Boolean,
  ): Boolean =
    !busy && when (credential) {
      is PushCredential.Stored.Ready -> true
      is PushCredential.Stored.Unreadable -> garminKeyHeld && garminCheckWanted
      is PushCredential.Stored.SignedOut -> false
    }

  /**
   * Whether the refresh control is drawn: only where a tap queues a run, over a library with rows
   * to refresh. Drawing and queueing read the same rule, so the control never does nothing.
   */
  fun offersRefresh(
    credential: PushCredential.Stored,
    hasLibrary: Boolean,
    garminKeyHeld: Boolean,
    garminCheckWanted: Boolean,
  ): Boolean =
    hasLibrary && canQueue(credential, busy = false, garminKeyHeld, garminCheckWanted)

  /**
   * Whether a tick that has no pull to run draws the stored rows as of the last sync. Only a
   * credential that cannot pull does, since a busy tap has its own run to finish. A ride the
   * background check stored is already on the file it wrote, so the tick leaves that file alone.
   */
  fun drawsLastSyncRows(credential: PushCredential.Stored, checkStored: Boolean): Boolean =
    credential !is PushCredential.Stored.Ready && !checkStored

  /** Null is a request to leave the last good file untouched. */
  fun snapshot(response: String?): String? = try {
    response?.let { JSONObject(it).optJSONObject("snapshot")?.toString() }
  } catch (_: Exception) {
    null
  }
}
