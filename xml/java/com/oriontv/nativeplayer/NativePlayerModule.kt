package com.oriontv.nativeplayer

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * Native module exposing Media3 playback controls to JavaScript.
 */
class NativePlayerModule(
  reactContext: ReactApplicationContext,
  private val controller: NativePlayerController
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = MODULE_NAME

  @ReactMethod
  fun load(url: String, options: ReadableMap?, promise: Promise) {
    controller.load(url, options, promise)
  }

  @ReactMethod
  fun play(promise: Promise) {
    controller.play(promise)
  }

  @ReactMethod
  fun pause(promise: Promise) {
    controller.pause(promise)
  }

  @ReactMethod
  fun seekTo(positionMs: Double, promise: Promise) {
    controller.seekTo(positionMs, promise)
  }

  @ReactMethod
  fun setRate(rate: Double, promise: Promise) {
    controller.setRate(rate, promise)
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    controller.getStatus(promise)
  }

  @ReactMethod
  fun release(promise: Promise) {
    controller.release(promise)
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required by React Native NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required by React Native NativeEventEmitter
  }

  companion object {
    const val MODULE_NAME = "OrionNativePlayer"
  }
}
