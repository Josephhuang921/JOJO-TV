package com.oriontv.nativeplayer

import android.content.Context
import android.view.SurfaceView
import android.view.ViewGroup
import android.widget.FrameLayout
import kotlin.math.roundToInt

/**
 * Non-focusable video surface container for Media3 ExoPlayer.
 *
 * Explicitly blocks TV focus (isFocusable=false, FOCUS_BLOCK_DESCENDANTS) so D-pad
 * navigation stays strictly in React Native overlays and controls.
 */
class NativePlayerView(
  context: Context,
  private val controller: NativePlayerController
) : FrameLayout(context) {

  val surfaceView: SurfaceView = SurfaceView(context).apply {
    isFocusable = false
    isFocusableInTouchMode = false
    setZOrderOnTop(false)
    setZOrderMediaOverlay(false)
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
  }

  private var resizeMode: String = RESIZE_MODE_CONTAIN
  private var videoWidth: Int = 0
  private var videoHeight: Int = 0
  private var pixelAspectRatio: Float = 1f

  private val measureAndLayoutRunnable = Runnable {
    val w = width
    val h = height
    if (w <= 0 || h <= 0) return@Runnable
    measure(
      MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
    )
    layout(left, top, right, bottom)
  }

  init {
    isFocusable = false
    isFocusableInTouchMode = false
    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
    keepScreenOn = true
    addView(surfaceView)
    controller.attachView(this)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    controller.attachView(this)
  }

  override fun onDetachedFromWindow() {
    controller.detachView(this)
    super.onDetachedFromWindow()
  }

  fun setResizeMode(mode: String?) {
    val normalized = when (mode?.lowercase()) {
      RESIZE_MODE_COVER -> RESIZE_MODE_COVER
      RESIZE_MODE_STRETCH -> RESIZE_MODE_STRETCH
      else -> RESIZE_MODE_CONTAIN
    }
    if (resizeMode != normalized) {
      resizeMode = normalized
      requestLayout()
    }
  }

  fun setVideoSize(width: Int, height: Int, pixelWidthHeightRatio: Float) {
    val safePar = if (pixelWidthHeightRatio.isFinite() && pixelWidthHeightRatio > 0f) {
      pixelWidthHeightRatio
    } else {
      1f
    }
    if (videoWidth != width || videoHeight != height || pixelAspectRatio != safePar) {
      videoWidth = width.coerceAtLeast(0)
      videoHeight = height.coerceAtLeast(0)
      pixelAspectRatio = safePar
      requestLayout()
    }
  }

  override fun requestLayout() {
    super.requestLayout()
    // Ensure React Native Yoga re-runs layout for child SurfaceView sizing.
    post(measureAndLayoutRunnable)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    val parentWidth = right - left
    val parentHeight = bottom - top
    if (parentWidth <= 0 || parentHeight <= 0) {
      return
    }

    if (resizeMode == RESIZE_MODE_STRETCH || videoWidth <= 0 || videoHeight <= 0) {
      surfaceView.layout(0, 0, parentWidth, parentHeight)
      return
    }

    val videoAspect = (videoWidth.toFloat() * pixelAspectRatio) / videoHeight.toFloat()
    val viewAspect = parentWidth.toFloat() / parentHeight.toFloat()

    var targetWidth = parentWidth
    var targetHeight = parentHeight

    if (resizeMode == RESIZE_MODE_COVER) {
      if (videoAspect > viewAspect) {
        targetWidth = (parentHeight * videoAspect).roundToInt()
      } else {
        targetHeight = (parentWidth / videoAspect).roundToInt()
      }
    } else {
      // contain (default)
      if (videoAspect > viewAspect) {
        targetHeight = (parentWidth / videoAspect).roundToInt()
      } else {
        targetWidth = (parentHeight * videoAspect).roundToInt()
      }
    }

    val childLeft = (parentWidth - targetWidth) / 2
    val childTop = (parentHeight - targetHeight) / 2
    surfaceView.layout(childLeft, childTop, childLeft + targetWidth, childTop + targetHeight)
  }

  companion object {
    const val RESIZE_MODE_CONTAIN = "contain"
    const val RESIZE_MODE_COVER = "cover"
    const val RESIZE_MODE_STRETCH = "stretch"
  }
}
