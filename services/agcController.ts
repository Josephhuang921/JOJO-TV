export type AgcMode = "standard" | "balanced" | "strong";

export interface AgcModeParams {
  targetRmsDb: number;
  deadbandDb: number;
  attackStepMaxDb: number;
  releaseFastStepDb: number;
  releaseSlowStepDb: number;
  releaseFastMarginDb: number;
  silenceGateDb: number;
  silenceFreezeMaxMs: number;
  silenceRecoveryStepDb: number;
  sourceChangeRecoveryStepDb: number;
  gainMinDb: number;
  gainMaxDb: number;
  smoothAttackAlpha: number;
  smoothReleaseAlpha: number;
  tickIntervalMs: number;
  /** Mirrors v15 static DynamicsProcessing MBC/Limiter curve for closed-loop ratio estimation */
  mbcThresholdDb: number;
  mbcRatio: number;
  mbcKneeWidthDb: number;
  mbcPostGainDb: number;
  limiterThresholdDb: number;
  limiterRatio: number;
}

const COMMON_AGC_PARAMS = {
  deadbandDb: 1.0, // 穩態允許超出 target 1dB（監督者修正：2dB 使廣告仍高對白約 3dB）
  attackStepMaxDb: 2.0, // 最快 40 dB/s（50ms tick，v31 加快廣告爆音壓制）
  releaseFastStepDb: 0.15, // 3 dB/s（50ms tick，監督者修正以符合回正片 2-4s 恢復）
  releaseSlowStepDb: 0.06, // 1.2 dB/s（50ms tick，監督者修正）
  releaseFastMarginDb: 4.0, // smoothed < target - 4 時快速恢復
  silenceGateDb: -40.0, // Visualizer 8-bit 量化底噪約 -42 dB
  silenceFreezeMaxMs: 5000, // 連續靜音最長凍結 5s，逾時緩慢回升至 0 避免換集/長安靜後卡低檔
  silenceRecoveryStepDb: 0.06, // 靜音逾時後每 tick 回升 0.06 dB（1.2 dB/s）
  sourceChangeRecoveryStepDb: 0.25, // 換集/換源時於靜音/低電平每 tick 較快收斂 0.25 dB（5 dB/s）
  gainMinDb: -20.0,
  gainMaxDb: 0.0, // 只 ducking，永不超過 v15 靜態增益
  smoothAttackAlpha: 0.6, // 快攻平滑
  smoothReleaseAlpha: 0.08, // 慢放平滑
  tickIntervalMs: 50,
  mbcKneeWidthDb: 10.0,
  limiterThresholdDb: -3.5,
  limiterRatio: 20.0,
} as const;

/**
 * 動態響度壓制（Visualizer AGC ducking）參數單一真相來源（v18）。
 * Kotlin 端鏡像：
 *  - android/app/src/main/java/com/oriontv/audiovolume/AgcController.kt
 *  - xml/java/com/oriontv/audiovolume/AgcController.kt
 */
export const AUDIO_AGC_PARAMS: Record<AgcMode, AgcModeParams> = {
  standard: {
    targetRmsDb: -16.0,
    mbcThresholdDb: -38.0,
    mbcRatio: 12.0,
    mbcPostGainDb: 23.0,
    ...COMMON_AGC_PARAMS,
  },
  balanced: {
    targetRmsDb: -16.0,
    mbcThresholdDb: -42.0,
    mbcRatio: 18.0,
    mbcPostGainDb: 27.0,
    ...COMMON_AGC_PARAMS,
    mbcKneeWidthDb: 12.0,
    limiterThresholdDb: -4.0,
  },
  strong: {
    targetRmsDb: -13.0,
    mbcThresholdDb: -40.0,
    mbcRatio: 16.0,
    mbcPostGainDb: 29.0,
    ...COMMON_AGC_PARAMS,
  },
};

export interface AgcState {
  gainDb: number;
  smoothedRmsDb: number | null;
  silenceTicks: number;
  sourceChangeRecovering: boolean;
}

/**
 * Static soft-knee MBC + Limiter forward curve (matches DynamicsProcessing v15 settings).
 * Given pre-MBC level `u = rawInputDb + inputGainDb`, returns post-effect output level in dBFS.
 */
export function simulateMbcStaticOutput(
  inputDb: number,
  params: Pick<
    AgcModeParams,
    | "mbcThresholdDb"
    | "mbcRatio"
    | "mbcKneeWidthDb"
    | "mbcPostGainDb"
    | "limiterThresholdDb"
    | "limiterRatio"
  >
): number {
  const halfKnee = params.mbcKneeWidthDb / 2.0;
  const kneeLo = params.mbcThresholdDb - halfKnee;
  const kneeHi = params.mbcThresholdDb + halfKnee;

  let y: number;
  if (inputDb <= kneeLo) {
    y = inputDb;
  } else if (inputDb < kneeHi) {
    const d = inputDb - kneeLo;
    y = inputDb + ((1.0 / params.mbcRatio - 1.0) * d * d) / (2.0 * params.mbcKneeWidthDb);
  } else {
    y = params.mbcThresholdDb + (inputDb - params.mbcThresholdDb) / params.mbcRatio;
  }

  y += params.mbcPostGainDb;

  if (y > params.limiterThresholdDb) {
    y = params.limiterThresholdDb + (y - params.limiterThresholdDb) / params.limiterRatio;
  }
  return y;
}

/**
 * Estimate local effective compression ratio `du / dy` (>= 1.0) at a given post-effect
 * output level `outputRmsDb` by inverting the static soft-knee MBC + Limiter curve.
 *
 * Used by closed-loop compensation `smoothedRmsDb += appliedDelta / effectiveRatio`
 * so AGC does not over-compensate by `mbcRatio` (12x/16x) when operating above MBC threshold.
 */
export function estimateMbcEffectiveRatio(
  outputRmsDb: number,
  params: Pick<
    AgcModeParams,
    | "mbcThresholdDb"
    | "mbcRatio"
    | "mbcKneeWidthDb"
    | "mbcPostGainDb"
    | "limiterThresholdDb"
    | "limiterRatio"
  >
): number {
  if (!Number.isFinite(outputRmsDb)) {
    return 1.0;
  }

  let yMbc = outputRmsDb;
  let limFactor = 1.0;
  if (outputRmsDb > params.limiterThresholdDb) {
    yMbc = params.limiterThresholdDb + (outputRmsDb - params.limiterThresholdDb) * params.limiterRatio;
    limFactor = params.limiterRatio;
  }

  const yUnpost = yMbc - params.mbcPostGainDb;
  const halfKnee = params.mbcKneeWidthDb / 2.0;
  const kneeLo = params.mbcThresholdDb - halfKnee;
  const yKneeHi = params.mbcThresholdDb + halfKnee / params.mbcRatio;

  if (yUnpost <= kneeLo) {
    return 1.0 * limFactor;
  }
  if (yUnpost >= yKneeHi) {
    return params.mbcRatio * limFactor;
  }

  const a = (1.0 / params.mbcRatio - 1.0) / (2.0 * params.mbcKneeWidthDb);
  const c = -(yUnpost - kneeLo);
  const disc = Math.max(0.0, 1.0 - 4.0 * a * c);
  const d = (-1.0 + Math.sqrt(disc)) / (2.0 * a);
  const slope = Math.max(1.0 / params.mbcRatio, 1.0 + 2.0 * a * d);
  return (1.0 / slope) * limFactor;
}

/**
 * 閉迴路 AGC 控制器（純邏輯、無 React Native 依賴）。
 * 每 tick（50ms）輸入實際輸出量測 RMS dBFS，回傳新的 inputGain（dB，範圍 [-20, 0]）。
 *
 * v18 閉迴路修正（選項 a：補償縮放 appliedDelta / effectiveRatio）：
 * - Visualizer 量測的是 MBC + makeup + Limiter 之後的輸出，AGC 調整的是 MBC 前 inputGain。
 * - v16 直接 `smoothed += appliedDelta` 在壓縮區（R=12/16）過補償 12-16 倍，導致攻擊變慢且波動訊號下增益抖動。
 * - 改為除以目前電平對應的靜態 MBC+Limiter 有效壓縮比 `effectiveRatio`：
 *   低於 knee 時 =1（零過沖）、knee 內平滑過渡、高於 knee 時 =R（準確匹配實際輸出變化）。
 * - 靜音凍結最長上限 5s（silenceFreezeMaxMs），逾時後以 1.2 dB/s 緩慢回升至 0，防止長靜音後卡低檔。
 * - 換集/換源呼叫 `onSourceChange()` 保留當前 gainDb（不瞬跳）、重置舊平滑歷史並啟動緩慢回升。
 */
export class AgcController {
  private _mode: AgcMode;
  private _params: AgcModeParams;
  private _gainDb: number = 0;
  private _smoothedRmsDb: number | null = null;
  private _silenceTicks: number = 0;
  private _sourceChangeRecovering: boolean = false;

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

  get silenceTicks(): number {
    return this._silenceTicks;
  }

  get sourceChangeRecovering(): boolean {
    return this._sourceChangeRecovering;
  }

  getState(): AgcState {
    return {
      gainDb: this._gainDb,
      smoothedRmsDb: this._smoothedRmsDb,
      silenceTicks: this._silenceTicks,
      sourceChangeRecovering: this._sourceChangeRecovering,
    };
  }

  reset(): void {
    this._gainDb = 0;
    this._smoothedRmsDb = null;
    this._silenceTicks = 0;
    this._sourceChangeRecovering = false;
  }

  /**
   * 換集/換源時呼叫：保留目前 gainDb（避免瞬跳回 0 造成爆音），
   * 清除舊片段的平滑歷史與靜音計數，並在靜音/低電平時緩慢回升至 0。
   */
  onSourceChange(): void {
    this._smoothedRmsDb = null;
    this._silenceTicks = 0;
    this._sourceChangeRecovering = this._gainDb < this._params.gainMaxDb;
  }

  tick(measuredRmsDb: number): number {
    if (!Number.isFinite(measuredRmsDb)) {
      return this._gainDb;
    }

    const p = this._params;
    const maxSilenceTicks = Math.max(1, Math.round(p.silenceFreezeMaxMs / p.tickIntervalMs));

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

    // 2. 增益調整（只 ducking；短靜音凍結防泵浦，長靜音逾時或換源後緩慢回升）
    const prevGainDb = this._gainDb;
    const excess = smoothed - p.targetRmsDb;
    if (measuredRmsDb <= p.silenceGateDb) {
      this._silenceTicks += 1;
      if (this._sourceChangeRecovering && this._gainDb < p.gainMaxDb) {
        this._gainDb += p.sourceChangeRecoveryStepDb;
      } else if (this._silenceTicks > maxSilenceTicks && this._gainDb < p.gainMaxDb) {
        this._gainDb += p.silenceRecoveryStepDb;
      }
    } else {
      this._silenceTicks = 0;
      if (excess > p.deadbandDb) {
        this._sourceChangeRecovering = false;
        this._gainDb -= Math.min(excess - p.deadbandDb, p.attackStepMaxDb);
      } else if (smoothed > p.silenceGateDb && smoothed < p.targetRmsDb - p.releaseFastMarginDb) {
        this._gainDb += p.releaseFastStepDb;
      } else if (smoothed > p.silenceGateDb && smoothed < p.targetRmsDb - p.deadbandDb) {
        this._gainDb += p.releaseSlowStepDb;
      } else {
        this._sourceChangeRecovering = false;
      }
    }

    // 3. clamp 至 [gainMinDb, gainMaxDb]
    if (this._gainDb < p.gainMinDb) {
      this._gainDb = p.gainMinDb;
    } else if (this._gainDb > p.gainMaxDb) {
      this._gainDb = p.gainMaxDb;
    }
    if (this._gainDb >= p.gainMaxDb) {
      this._sourceChangeRecovering = false;
    }

    // 4. v27 1:1 閉迴路增益差補償（AGC 已改調 MBC 之後的 Limiter.postGain，直接對應 1:1 dB 輸出衰減）
    const appliedDelta = this._gainDb - prevGainDb;
    if (appliedDelta !== 0) {
      this._smoothedRmsDb = smoothed + appliedDelta;
    }

    return this._gainDb;
  }
}
