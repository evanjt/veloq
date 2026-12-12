package com.veloq

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.turbomodule.core.interfaces.CallInvokerHolder

@ReactModule(name = VeloqrsModule.NAME)
class VeloqrsModule(reactContext: ReactApplicationContext) :
  NativeVeloqrsSpec(reactContext) {

  override fun getName(): String {
    return NAME
  }

  // Two native methods implemented in cpp-adapter.cpp, and ultimately
  // veloqrs.cpp

  external fun nativeInstallRustCrate(runtimePointer: Long, callInvoker: CallInvokerHolder): Boolean
  external fun nativeCleanupRustCrate(runtimePointer: Long): Boolean
  external fun nativeRuntimeTornDown()

  override fun installRustCrate(): Boolean {
    val context = this.reactApplicationContext
    return nativeInstallRustCrate(
      context.javaScriptContextHolder!!.get(),
      context.jsCallInvokerHolder!!
    )
  }

  override fun cleanupRustCrate(): Boolean {
    return nativeCleanupRustCrate(
      this.reactApplicationContext.javaScriptContextHolder!!.get()
    )
  }

  // The engine outlives the JavaScript runtime, and a reload frees the runtime
  // without running clearObserver, so the observer it registered is let go
  // here, before the next runtime installs its own.
  override fun invalidate() {
    nativeRuntimeTornDown()
    super.invalidate()
  }

  companion object {
    const val NAME = "Veloqrs"

    init {
      System.loadLibrary("veloqrs")
      System.loadLibrary("veloqrs_jni")
    }
  }
}