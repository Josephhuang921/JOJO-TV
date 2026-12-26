package com.oriontv.audiovolume

import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Pure Kotlin AGC ducking controller (no Android dependencies).
 *
 * Parameter values mirror `AUDIO_AGC_PARAMS` in `services/agcController.ts`
 * (re-exported by `services/audioVolume.ts`, single source of truth).
 *
 * Uses Double internally to match JS IEEE-754 arithmetic precision.
 *
 * v18 closed-loop compensation (Option A: appliedDelta / effectiveRatio):
 * - Visualizer measures post-MBC/Limiter output while AGC controls pre-MBC inputGain.
 * - Scaling `appliedDelta` by `1 / effectiveRatio(smoothed)` avoids 12x-16x over-compensation
 *   in the MBC compression zone while retaining full 1:1 compensation below the MBC knee.
 * - Silence freeze is bounded by `SILENCE_FREEZE_MAX_MS` (5s); beyond that, gain slowly
 *   recovers toward 0 dB to prevent getting stuck ducked after long silences.
 * - `onSourceChange()` preserves current `gainDb` (no sudden jump), clears stale smoothing
 *   history, and allows gentle ramp recovery on episode/source switches.
 */
class AgcController(val mode: String) {

  val targetRmsDb: Double = when (mode) {
    MODE_STRONG -> STRONG_TARGET_RMS_DB
    MODE_BALANCED -> BALANCED_TARGET_RMS_DB
    else -> STANDARD_TARGET_RMS_DB
  }

  val mbcThresholdDb: Double = when (mode) {
    MODE_STRONG -> STRONG_MBC_THRESHOLD_DB
    MODE_BALANCED -> BALANCED_MBC_THRESHOLD_DB
    else -> STANDARD_MBC_THRESHOLD_DB
  }

  val mbcRatio: Double = when (mode) {
    MODE_STRONG -> STRONG_MBC_RATIO
    MODE_BALANCED -> BALANCED_MBC_RATIO
    else -> STANDARD_MBC_RATIO
  }

  val mbcPostGainDb: Double = when (mode) {
    MODE_STRONG -> STRONG_MBC_POST_GAIN_DB
    MODE_BALANCED -> BALANCED_MBC_POST_GAIN_DB
    else -> STANDARD_MBC_POST_GAIN_DB
  }

  val mbcKneeWidthDb: Double = when (mode) {
    MODE_STRONG -> STRONG_MBC_KNEE_WIDTH_DB
    MODE_BALANCED -> BALANCED_MBC_KNEE_WIDTH_DB
    else -> STANDARD_MBC_KNEE_WIDTH_DB
  }

  val limiterThresholdDb: Double = when (mode) {
    MODE_STRONG -> STRONG_LIMITER_THRESHOLD_DB
    MODE_BALANCED -> BALANCED_LIMITER_THRESHOLD_DB
    else -> STANDARD_LIMITER_THRESHOLD_DB
  }

  var gainDb: Double = 0.0
    private set

  var smoothedRmsDb: Double? = null
    private set

  var silenceTicks: Int = 0
    private set

  var sourceChangeRecovering: Boolean = false
    private set

  fun reset() {
    gainDb = 0.0
    smoothedRmsDb = null
    silenceTicks = 0
    sourceChangeRecovering = false
  }

  /**
   * Called on episode/source change: preserves current `gainDb` (avoids sudden jump to 0),
   * clears stale RMS smoothing history, and enables gentle ramp recovery during quiet intros.
   */
  fun onSourceChange() {
    smoothedRmsDb = null
    silenceTicks = 0
    sourceChangeRecovering = gainDb < GAIN_MAX_DB
  }

  /**
   * Estimates local effective compression ratio `du / dy` (>= 1.0) at a post-effect output level
   * by inverting the static soft-knee MBC + Limiter curve.
   */
  fun estimateEffectiveRatio(outputRmsDb: Double): Double {
    if (!outputRmsDb.isFinite()) return 1.0

    var yMbc = outputRmsDb
    var limFactor = 1.0
    if (outputRmsDb > limiterThresholdDb) {
      yMbc = limiterThresholdDb + (outputRmsDb - limiterThresholdDb) * LIMITER_RATIO
      limFactor = LIMITER_RATIO
    }

    val yUnpost = yMbc - mbcPostGainDb
    val halfKnee = mbcKneeWidthDb / 2.0
    val kneeLo = mbcThresholdDb - halfKnee
    val yKneeHi = mbcThresholdDb + halfKnee / mbcRatio

    if (yUnpost <= kneeLo) return 1.0 * limFactor
    if (yUnpost >= yKneeHi) return mbcRatio * limFactor

    val a = (1.0 / mbcRatio - 1.0) / (2.0 * mbcKneeWidthDb)
    val c = -(yUnpost - kneeLo)
    val disc = max(0.0, 1.0 - 4.0 * a * c)
    val d = (-1.0 + sqrt(disc)) / (2.0 * a)
    val slope = max(1.0 / mbcRatio, 1.0 + 2.0 * a * d)
    return (1.0 / slope) * limFactor
  }

  /**
   * Advances controller by one 50ms tick with the measured post-effect RMS dBFS.
   * Returns the updated input gain in dB, clamped to [GAIN_MIN_DB, GAIN_MAX_DB].
   */
  fun tick(measuredRmsDb: Double): Double {
    if (!measuredRmsDb.isFinite()) {
      return gainDb
    }

    val maxSilenceTicks = max(1, (SILENCE_FREEZE_MAX_MS.toDouble() / TICK_INTERVAL_MS.toDouble()).roundToInt())

    // 1. Asymmetric smoothing (fast attack, slow release)
    val prev = smoothedRmsDb
    val smoothed = when {
      prev == null -> measuredRmsDb
      measuredRmsDb > prev -> prev + (measuredRmsDb - prev) * SMOOTH_ATTACK_ALPHA
      else -> prev + (measuredRmsDb - prev) * SMOOTH_RELEASE_ALPHA
    }
    smoothedRmsDb = smoothed

    // 2. Ducking / release logic (bounded silence freeze to avoid pumping without getting stuck)
    val prevGainDb = gainDb
    val excess = smoothed - targetRmsDb
    if (measuredRmsDb <= SILENCE_GATE_DB) {
      silenceTicks += 1
      if (sourceChangeRecovering && gainDb < GAIN_MAX_DB) {
        gainDb += SOURCE_CHANGE_RECOVERY_STEP_DB
      } else if (silenceTicks > maxSilenceTicks && gainDb < GAIN_MAX_DB) {
        gainDb += SILENCE_RECOVERY_STEP_DB
      }
    } else {
      silenceTicks = 0
      when {
        excess > DEADBAND_DB -> {
          sourceChangeRecovering = false
          gainDb -= min(excess - DEADBAND_DB, ATTACK_STEP_MAX_DB)
        }
        smoothed > SILENCE_GATE_DB && smoothed < targetRmsDb - RELEASE_FAST_MARGIN_DB -> {
          gainDb += RELEASE_FAST_STEP_DB
        }
        smoothed > SILENCE_GATE_DB && smoothed < targetRmsDb - DEADBAND_DB -> {
          gainDb += RELEASE_SLOW_STEP_DB
        }
        else -> {
          sourceChangeRecovering = false
        }
      }
    }

    // 3. Clamp to [GAIN_MIN_DB, GAIN_MAX_DB]
    if (gainDb < GAIN_MIN_DB) {
      gainDb = GAIN_MIN_DB
    } else if (gainDb > GAIN_MAX_DB) {
      gainDb = GAIN_MAX_DB
    }
    if (gainDb >= GAIN_MAX_DB) {
      sourceChangeRecovering = false
    }

    // 4. v27 1:1 closed-loop gain-delta compensation (AGC controls post-MBC Limiter.postGain)
    val appliedDelta = gainDb - prevGainDb
    if (appliedDelta != 0.0) {
      smoothedRmsDb = smoothed + appliedDelta
    }

    return gainDb
  }

  companion object {
    const val MODE_STANDARD = "standard"
    const val MODE_BALANCED = "balanced"
    const val MODE_STRONG = "strong"

    // Mirrors AUDIO_AGC_PARAMS in services/agcController.ts
    const val STANDARD_TARGET_RMS_DB = -16.0
    const val BALANCED_TARGET_RMS_DB = -16.0
    const val STRONG_TARGET_RMS_DB = -13.0
    const val STANDARD_MBC_THRESHOLD_DB = -38.0
    const val BALANCED_MBC_THRESHOLD_DB = -42.0
    const val STRONG_MBC_THRESHOLD_DB = -40.0
    const val STANDARD_MBC_RATIO = 12.0
    const val BALANCED_MBC_RATIO = 18.0
    const val STRONG_MBC_RATIO = 16.0
    const val STANDARD_MBC_POST_GAIN_DB = 23.0
    const val BALANCED_MBC_POST_GAIN_DB = 27.0
    const val STRONG_MBC_POST_GAIN_DB = 29.0
    const val STANDARD_MBC_KNEE_WIDTH_DB = 10.0
    const val BALANCED_MBC_KNEE_WIDTH_DB = 12.0
    const val STRONG_MBC_KNEE_WIDTH_DB = 10.0
    const val STANDARD_LIMITER_THRESHOLD_DB = -3.5
    const val BALANCED_LIMITER_THRESHOLD_DB = -4.0
    const val STRONG_LIMITER_THRESHOLD_DB = -3.5
    const val LIMITER_RATIO = 20.0

    const val DEADBAND_DB = 1.0 // steady-state allowance above target (supervisor tuning)
    const val ATTACK_STEP_MAX_DB = 2.0        // max 40 dB/s at 50ms tick (v31: faster loud-ad ducking)
    const val RELEASE_FAST_STEP_DB = 0.15     // 3 dB/s at 50ms tick (supervisor tuning: 2-4s recovery)
    const val RELEASE_SLOW_STEP_DB = 0.06     // 1.2 dB/s at 50ms tick (supervisor tuning)
    const val RELEASE_FAST_MARGIN_DB = 4.0    // fast release when smoothed < target - 4
    const val SILENCE_GATE_DB = -40.0         // 8-bit Visualizer quantization floor ~ -42 dB
    const val SILENCE_FREEZE_MAX_MS = 5000L   // max continuous silence freeze before slow recovery
    const val SILENCE_RECOVERY_STEP_DB = 0.06 // 1.2 dB/s gentle recovery after freeze cap
    const val SOURCE_CHANGE_RECOVERY_STEP_DB = 0.25 // 5.0 dB/s smoother faster convergence on episode/source change
    const val GAIN_MIN_DB = -20.0
    const val GAIN_MAX_DB = 0.0               // ducking only; never exceeds v15 static gain
    const val SMOOTH_ATTACK_ALPHA = 0.6
    const val SMOOTH_RELEASE_ALPHA = 0.08
    const val TICK_INTERVAL_MS = 50L
    const val SILENCE_FLOOR_DB = -60.0

    /**
     * Converts unsigned 8-bit PCM waveform (centered at 128) to RMS dBFS.
     * Returns -60.0 dBFS when waveform is empty or RMS is 0.
     */
    fun computeWaveformRmsDb(waveform: ByteArray): Double {
      if (waveform.isEmpty()) return SILENCE_FLOOR_DB
      var sumSquares = 0.0
      for (b in waveform) {
        val sample = (b.toInt() and 0xFF) - 128
        sumSquares += (sample * sample).toDouble()
      }
      val rms = sqrt(sumSquares / waveform.size.toDouble())
      if (rms <= 0.0) return SILENCE_FLOOR_DB
      return 20.0 * log10(rms / 128.0)
    }
  }
}
