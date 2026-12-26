package com.oriontv.immersive

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.Window
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Native module to toggle true immersive fullscreen (hide status + navigation bars)
 * on mobile/tablet playback screens and restore dark system bars on exit.
 */
class ImmersiveModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = MODULE_NAME

  @ReactMethod
  fun enterImmersive() {
    runWithActiveWindow { window ->
      applyDarkSystemBars(window)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.systemBarsBehavior =
          WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.isAppearanceLightNavigationBars = false
        controller.isAppearanceLightStatusBars = false
        controller.hide(WindowInsetsCompat.Type.systemBars())
      } else {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility =
          (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_FULLSCREEN)
      }
    }
  }

  @ReactMethod
  fun exitImmersive() {
    runWithActiveWindow { window ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightNavigationBars = false
        controller.isAppearanceLightStatusBars = false
        controller.show(WindowInsetsCompat.Type.systemBars())
      } else {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
      }
      applyDarkSystemBars(window)
    }
  }

  private fun applyDarkSystemBars(window: Window) {
    @Suppress("DEPRECATION")
    window.statusBarColor = Color.BLACK
    @Suppress("DEPRECATION")
    window.navigationBarColor = Color.BLACK
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      @Suppress("DEPRECATION")
      window.navigationBarDividerColor = Color.BLACK
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    }
  }

  private fun runWithActiveWindow(action: (Window) -> Unit) {
    val activity: Activity = currentActivity ?: return
    if (activity.isFinishing || activity.isDestroyed) return
    activity.runOnUiThread {
      try {
        if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
        val window = activity.window ?: return@runOnUiThread
        action(window)
      } catch (_: Throwable) {
        // Safely ignore window errors on exotic OEM builds
      }
    }
  }

  companion object {
    const val MODULE_NAME = "OrionImmersive"
  }
}
