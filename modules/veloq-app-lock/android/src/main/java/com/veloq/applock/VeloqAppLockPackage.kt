package com.veloq.applock

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Attaches the app lock's cover and picture rule to the main activity when it is created, from the
 * stored setting, before JavaScript runs. Expo autolinking finds a package by a file named
 * `*Package.kt` that imports [Package].
 */
class VeloqAppLockPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(CoverOnMainActivity)
}

private object CoverOnMainActivity : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    AppLockCover.attach(activity)
  }

  override fun onUserLeaveHint(activity: Activity) {
    AppLockCover.userLeaving(activity)
  }

  override fun onResume(activity: Activity) {
    AppLockCover.resumed(activity)
  }

  override fun onDestroy(activity: Activity) {
    AppLockCover.detach(activity)
  }
}
