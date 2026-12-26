package com.oriontv.nativeplayer

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import java.util.WeakHashMap

/**
 * ReactPackage registering OrionNativePlayer module and OrionNativePlayerView manager.
 * Shares a single NativePlayerController instance per ReactApplicationContext.
 */
class NativePlayerPackage : ReactPackage {

  private fun getOrCreateController(reactContext: ReactApplicationContext): NativePlayerController {
    synchronized(controllers) {
      return controllers.getOrPut(reactContext) {
        NativePlayerController(reactContext)
      }
    }
  }

  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(NativePlayerModule(reactContext, getOrCreateController(reactContext)))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(NativePlayerViewManager(getOrCreateController(reactContext)))

  companion object {
    private val controllers = WeakHashMap<ReactApplicationContext, NativePlayerController>()
  }
}
