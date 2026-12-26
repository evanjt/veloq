package com.veloq

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// Tells JavaScript the system zone moved, so it resets its cached offset.
class ZoneChangeReceiver(private val emit: () -> Unit) : BroadcastReceiver() {

  override fun onReceive(context: Context?, intent: Intent?) {
    deliver(intent?.action)
  }

  fun deliver(action: String?) {
    if (action == Intent.ACTION_TIMEZONE_CHANGED) emit()
  }
}
