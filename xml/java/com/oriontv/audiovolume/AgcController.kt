package com.oriontv.audiovolume

import kotlin.math.log10
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Pure Kotlin AGC ducking controller (no Android dependencies).
 *
 * Parameter values mirror `AUDIO_AGC_PARAMS` in `services/agcController.ts`
 * (re-exported by `services/audioVolume.ts`, single source of truth).
 *
 * Uses Double internally to match JS IEEE-754 arithmetic precision.
 */
class AgcController(val mode: String) {

  val targetRmsDb: Double = when (mode) {
    MODE_STRONG -> STRONG_TARGET_RMS_DB
    else -> STANDARD_TARGET_RMS_DB
  }

  var gainDb: Double = 0.0
    private set

  var smoothedRmsDb: Double? = null
    private set

  fun reset() {
    gainDb = 0.0
    smoothedRmsDb = null
  }

  /**
   * Advances controller by one 50ms tick with the measured post-effect RMS dBFS.
   * Returns the updated input gain in dB, clamped to [GAIN_MIN_DB, GAIN_MAX_DB].
   */
  fun tick(measuredRmsDb: Double): Double {
    if (!measuredRmsDb.isFinite()) {
      return gainDb
    }

    // 1. Asymmetric smoothing (fast attack, slow release)
    val prev = smoothedRmsDb
    val smoothed = when {
      prev == null -> measuredRmsDb
      measuredRmsDb > prev -> prev + (measuredRmsDb - prev) * SMOOTH_ATTACK_ALPHA
      else -> prev + (measuredRmsDb - prev) * SMOOTH_RELEASE_ALPHA
    }
    smoothedRmsDb = smoothed

    // 2. Ducking / release logic (freeze during silence to avoid pumping)
    val prevGainDb = gainDb
    val excess = smoothed - targetRmsDb
    when {
      measuredRmsDb <= SILENCE_GATE_DB -> {
        // Instant silence freezes gain immediately (no waiting for smoothed decay)
      }
      excess > DEADBAND_DB -> {
        gainDb -= min(excess - DEADBAND_DB, ATTACK_STEP_MAX_DB)
      }
      smoothed > SILENCE_GATE_DB && smoothed < targetRmsDb - RELEASE_FAST_MARGIN_DB -> {
        gainDb += RELEASE_FAST_STEP_DB
      }
      smoothed > SILENCE_GATE_DB && smoothed < targetRmsDb - DEADBAND_DB -> {
        gainDb += RELEASE_SLOW_STEP_DB
      }
    }

    // 3. Clamp to [GAIN_MIN_DB, GAIN_MAX_DB]
    if (gainDb < GAIN_MIN_DB) {
      gainDb = GAIN_MIN_DB
    } else if (gainDb > GAIN_MAX_DB) {
      gainDb = GAIN_MAX_DB
    }

    // 4. Closed-loop gain-delta compensation: prevent self-inflicted ducking steps from
    // lagging through the 0.08 slow-release EMA and causing ~6 dB overshoot.
    val appliedDelta = gainDb - prevGainDb
    if (appliedDelta != 0.0) {
      smoothedRmsDb = smoothed + appliedDelta
    }

    return gainDb
  }

  companion object {
    const val MODE_STANDARD = "standard"
    const val MODE_STRONG = "strong"

    // Mirrors AUDIO_AGC_PARAMS in services/agcController.ts
    const val STANDARD_TARGET_RMS_DB = -16.0
    const val STRONG_TARGET_RMS_DB = -13.0
    const val DEADBAND_DB = 1.0 // steady-state allowance above target (supervisor tuning)
    const val ATTACK_STEP_MAX_DB = 1.5        // max 30 dB/s at 50ms tick
    const val RELEASE_FAST_STEP_DB = 0.15     // 3 dB/s at 50ms tick (supervisor tuning: 2-4s recovery)
    const val RELEASE_SLOW_STEP_DB = 0.06     // 1.2 dB/s at 50ms tick (supervisor tuning)
    const val RELEASE_FAST_MARGIN_DB = 4.0    // fast release when smoothed < target - 4
    const val SILENCE_GATE_DB = -40.0         // 8-bit Visualizer quantization floor ~ -42 dB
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
