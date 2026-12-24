export type AgcMode = "standard" | "strong";

export interface AgcModeParams {
  targetRmsDb: number;
  deadbandDb: number;
  attackStepMaxDb: number;
  releaseFastStepDb: number;
  releaseSlowStepDb: number;
  releaseFastMarginDb: number;
  silenceGateDb: number;
  gainMinDb: number;
  gainMaxDb: number;
  smoothAttackAlpha: number;
  smoothReleaseAlpha: number;
  tickIntervalMs: number;
}

const COMMON_AGC_PARAMS = {
  deadbandDb: 1.0, // 穩態允許超出 target 1dB（監督者修正：2dB 使廣告仍高對白約 3dB）
  attackStepMaxDb: 1.5, // 最快 30 dB/s（50ms tick）
  releaseFastStepDb: 0.15, // 3 dB/s（50ms tick，監督者修正以符合回正片 2-4s 恢復）
  releaseSlowStepDb: 0.06, // 1.2 dB/s（50ms tick，監督者修正）
  releaseFastMarginDb: 4.0, // smoothed < target - 4 時快速恢復
  silenceGateDb: -40.0, // Visualizer 8-bit 量化底噪約 -42 dB
  gainMinDb: -20.0,
  gainMaxDb: 0.0, // 只 ducking，永不超過 v15 靜態增益
  smoothAttackAlpha: 0.6, // 快攻平滑
  smoothReleaseAlpha: 0.08, // 慢放平滑
  tickIntervalMs: 50,
} as const;

/**
 * 動態響度壓制（Visualizer AGC ducking）參數單一真相來源（v16）。
 * Kotlin 端鏡像：android/app/src/main/java/com/oriontv/audiovolume/AgcController.kt
 */
export const AUDIO_AGC_PARAMS: Record<AgcMode, AgcModeParams> = {
  standard: {
    targetRmsDb: -16.0,
    ...COMMON_AGC_PARAMS,
  },
  strong: {
    targetRmsDb: -13.0,
    ...COMMON_AGC_PARAMS,
  },
};

export interface AgcState {
  gainDb: number;
  smoothedRmsDb: number | null;
}

/**
 * 閉迴路 AGC 控制器（純邏輯、無 React Native 依賴）。
 * 每 tick（50ms）輸入實際輸出量測 RMS dBFS，回傳新的 inputGain（dB，範圍 [-20, 0]）。
 */
export class AgcController {
  private _mode: AgcMode;
  private _params: AgcModeParams;
  private _gainDb: number = 0;
  private _smoothedRmsDb: number | null = null;

  constructor(mode: AgcMode) {
    this._mode = mode;
    this._params = AUDIO_AGC_PARAMS[mode];
  }

  get mode(): AgcMode {
    return this._mode;
  }

  get params(): AgcModeParams {
    return this._params;
  }

  get gainDb(): number {
    return this._gainDb;
  }

  get smoothedRmsDb(): number | null {
    return this._smoothedRmsDb;
  }

  getState(): AgcState {
    return {
      gainDb: this._gainDb,
      smoothedRmsDb: this._smoothedRmsDb,
    };
  }

  reset(): void {
    this._gainDb = 0;
    this._smoothedRmsDb = null;
  }

  tick(measuredRmsDb: number): number {
    if (!Number.isFinite(measuredRmsDb)) {
      return this._gainDb;
    }

    const p = this._params;

    // 1. 量測平滑（快攻、慢放）
    let smoothed: number;
    if (this._smoothedRmsDb === null) {
      smoothed = measuredRmsDb;
    } else if (measuredRmsDb > this._smoothedRmsDb) {
      smoothed = this._smoothedRmsDb + (measuredRmsDb - this._smoothedRmsDb) * p.smoothAttackAlpha;
    } else {
      smoothed = this._smoothedRmsDb + (measuredRmsDb - this._smoothedRmsDb) * p.smoothReleaseAlpha;
    }
    this._smoothedRmsDb = smoothed;

    // 2. 增益調整（只 ducking，靜音凍結防泵浦）
    const prevGainDb = this._gainDb;
    const excess = smoothed - p.targetRmsDb;
    if (measuredRmsDb <= p.silenceGateDb) {
      // 即時靜音立即凍結（不等 smoothed 衰減到 gate，避免停頓尾巴泵浦）
    } else if (excess > p.deadbandDb) {
      this._gainDb -= Math.min(excess - p.deadbandDb, p.attackStepMaxDb);
    } else if (smoothed > p.silenceGateDb && smoothed < p.targetRmsDb - p.releaseFastMarginDb) {
      this._gainDb += p.releaseFastStepDb;
    } else if (smoothed > p.silenceGateDb && smoothed < p.targetRmsDb - p.deadbandDb) {
      this._gainDb += p.releaseSlowStepDb;
    }

    // 3. clamp 至 [gainMinDb, gainMaxDb]
    if (this._gainDb < p.gainMinDb) {
      this._gainDb = p.gainMinDb;
    } else if (this._gainDb > p.gainMaxDb) {
      this._gainDb = p.gainMaxDb;
    }

    // 4. 閉迴路增益差補償：避免自身 ducking 步階被 0.08 慢放平滑滯後而過沖（~6dB overshoot）
    const appliedDelta = this._gainDb - prevGainDb;
    if (appliedDelta !== 0) {
      this._smoothedRmsDb = smoothed + appliedDelta;
    }

    return this._gainDb;
  }
}
