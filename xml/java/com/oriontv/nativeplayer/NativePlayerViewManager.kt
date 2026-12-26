package com.oriontv.nativeplayer

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

/**
 * ViewManager exposing OrionNativePlayerView for React Native Old Architecture.
 */
class NativePlayerViewManager(
  private val controller: NativePlayerController
) : SimpleViewManager<NativePlayerView>() {

  override fun getName(): String = REACT_CLASS

  override fun createViewInstance(reactContext: ThemedReactContext): NativePlayerView {
    return NativePlayerView(reactContext, controller)
  }

  @ReactProp(name = "resizeMode")
  fun setResizeMode(view: NativePlayerView, resizeMode: String?) {
    view.setResizeMode(resizeMode)
  }

  override fun onDropViewInstance(view: NativePlayerView) {
    controller.releaseForView(view)
    super.onDropViewInstance(view)
  }

  companion object {
    const val REACT_CLASS = "OrionNativePlayerView"
  }
}
