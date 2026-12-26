import { NativeModules, PermissionsAndroid, Platform } from "react-native";
export { AUDIO_AGC_PARAMS } from "./agcController";
export type { AgcMode, AgcModeParams, AgcState } from "./agcController";

export type AudioVolumeMode = "off" | "standard" | "balanced" | "strong";

export const DEFAULT_AUDIO_VOLUME_MODE: AudioVolumeMode = "standard";

export interface AudioVolumeModeParams {
  inputGainDb: number;
  mbcThresholdDb: number;
  mbcRatio: number;
  mbcAttackMs: number;
  mbcReleaseMs: number;
  mbcKneeWidthDb: number;
  mbcPreGainDb: number;
  mbcPostGainDb: number;
  mbcCutoffHz: number;
  mbcNoiseGateThresholdDb: number;
  mbcExpanderRatio: number;
  limiterThresholdDb: number;
  limiterRatio: number;
  limiterAttackMs: number;
  limiterReleaseMs: number;
  limiterPostGainDb: number;
  /** SDK < 28 或 DynamicsProcessing 失敗時的 LoudnessEnhancer fallback 增益（mB） */
  loudnessGainMb: number;
}

/**
 * 響度正規化參數單一真相來源（v15 強壓縮正規化版：標準約 +16dB、強約 +20dB 估算正片增益）。
 * 原生實作（android/app/src/main/java/com/oriontv/audiovolume/AudioVolumeModule.kt）
 * 的 STANDARD_PARAMS / BALANCED_PARAMS / STRONG_PARAMS 必須與此表保持一致。
 *
 * 設計理由：
 * - 處理鏈順序：inputGain → PreEQ(關) → MBC(1 band, cutoff 20000 全頻) → PostEQ(關) → Limiter。
 * - threshold 是 inputGain/preGain 後電平的 dBFS；v14 有效門檻為標準 -36 / 強 -44，但 ratio 3/4 太低。
 * - v15 將 inputGain 歸零，使 threshold 語意直接對應輸入（有效 -38 / -40 dBFS），
 *   避免廣告峰值先被 +10 / +14 dB 推高。
 * - ratio 12 / 16 使正片與廣告皆遠高於門檻時，輸出差約縮為「輸入差 / ratio」。
 * - postGain makeup（+23 / +29 dB）補回正片至約 v14 響度。
 * - attack 3ms 抓取廣告起始；release 400 / 500ms 慢釋放降低對白抽吸與音樂泵浦
 *   （代價：響段後約半秒背景較壓、動態變平、底噪在停頓時會被 makeup 抬高）。
 * - knee 10dB 軟拐點；兩檔 limiter 皆設 -3.5dB（峰值上限接近）、ratio 20 僅處理峰值。
 * - 移除 LoudnessEnhancer 疊加：LE 為獨立 insert effect，其增益不經 MBC 壓縮比
 *   （實際順序由系統 effect chain 決定），會把正片與廣告等量放大。
 *   SDK >= 28 且 DynamicsProcessing 成功時只回傳 dynamics@session/@global；
 *   僅在 DP 失敗或 SDK < 28 時 fallback LE（800 / 1200 mB 保守增益；
 *   此路徑無 MBC，廣告壓制有限，廣告仍會等量變大）。
 * - 優先掛載至 expo-av 播放器真 audio session（> 0）；找不到時 fallback session 0（global output mix）。
 */
export const AUDIO_VOLUME_PARAMS: Record<
  Exclude<AudioVolumeMode, "off">,
  AudioVolumeModeParams
> = {
  standard: {
    inputGainDb: 0,
    mbcThresholdDb: -38,
    mbcRatio: 12,
    mbcAttackMs: 3,
    mbcReleaseMs: 400,
    mbcKneeWidthDb: 10,
    mbcPreGainDb: 0,
    mbcPostGainDb: 23,
    mbcCutoffHz: 20000,
    mbcNoiseGateThresholdDb: -90,
    mbcExpanderRatio: 1,
    limiterThresholdDb: -3.5,
    limiterRatio: 20,
    limiterAttackMs: 1,
    limiterReleaseMs: 100,
    limiterPostGainDb: 0,
    loudnessGainMb: 800,
  },
  balanced: {
    inputGainDb: 0,
    mbcThresholdDb: -42,
    mbcRatio: 18,
    mbcAttackMs: 2,
    mbcReleaseMs: 600,
    mbcKneeWidthDb: 12,
    mbcPreGainDb: 0,
    mbcPostGainDb: 27,
    mbcCutoffHz: 20000,
    mbcNoiseGateThresholdDb: -90,
    mbcExpanderRatio: 1,
    limiterThresholdDb: -4.0,
    limiterRatio: 20,
    limiterAttackMs: 1,
    limiterReleaseMs: 120,
    limiterPostGainDb: 0,
    loudnessGainMb: 600,
  },
  strong: {
    inputGainDb: 0,
    mbcThresholdDb: -40,
    mbcRatio: 16,
    mbcAttackMs: 3,
    mbcReleaseMs: 500,
    mbcKneeWidthDb: 10,
    mbcPreGainDb: 0,
    mbcPostGainDb: 29,
    mbcCutoffHz: 20000,
    mbcNoiseGateThresholdDb: -90,
    mbcExpanderRatio: 1,
    limiterThresholdDb: -3.5,
    limiterRatio: 20,
    limiterAttackMs: 1,
    limiterReleaseMs: 100,
    limiterPostGainDb: 0,
    loudnessGainMb: 1200,
  },
};

export const AUDIO_VOLUME_MODE_GAIN_LABELS: Record<AudioVolumeMode, string> = {
  off: "關",
  standard: "標準 +16dB",
  balanced: "夜間／平衡",
  strong: "強 +20dB",
};

export interface FormattedAudioVolumeStatus {
  text: string;
  isError: boolean;
}

/**
 * 將原生回傳的 effect 狀態字串轉為使用者可讀的繁中說明。
 */
export function formatAudioVolumeStatus(
  mode: AudioVolumeMode,
  effectStatus: string | null | undefined
): FormattedAudioVolumeStatus {
  const safeMode = normalizeAudioVolumeMode(mode);
  if (safeMode === "off") {
    return { text: "已關閉（使用影片原始音量）", isError: false };
  }

  const modeLabel = AUDIO_VOLUME_MODE_GAIN_LABELS[safeMode];
  const raw = typeof effectStatus === "string" ? effectStatus.trim() : "";

  if (!raw) {
    return { text: "尚未檢測（開啟設定或播放後自動啟用）", isError: false };
  }

  if (raw.startsWith("error")) {
    const reason = raw.startsWith("error:") ? raw.slice(6).trim() : "";
    return {
      text: `啟用失敗（${reason || "未知錯誤"}）`,
      isError: true,
    };
  }

  const pipeIndex = raw.indexOf("|");
  const baseRaw = pipeIndex >= 0 ? raw.slice(0, pipeIndex).trim() : raw;
  const agcFlag = pipeIndex >= 0 ? raw.slice(pipeIndex + 1).trim() : "";

  const atIndex = baseRaw.indexOf("@");
  const effectKey = atIndex >= 0 ? baseRaw.slice(0, atIndex) : baseRaw;
  const sessionScope = atIndex >= 0 ? baseRaw.slice(atIndex + 1) : "";
  const scopeLabel =
    sessionScope === "session"
      ? "播放器 session"
      : sessionScope === "global"
      ? "全域混音，可能不作用"
      : "";
  const agcSuffix =
    agcFlag === "agc-denied"
      ? "；動態壓制未授權，點選標準/強以授權"
      : agcFlag === "agc-unavailable"
      ? "；動態壓制不可用"
      : "";
  const detailLabel = (scopeLabel ? `${scopeLabel}，${modeLabel}` : modeLabel) + agcSuffix;

  switch (effectKey) {
    case "dynamics+agc":
      return {
        text: `DynamicsProcessing＋動態壓制已啟用（${detailLabel}）`,
        isError: false,
      };
    case "dynamics+loudness":
      return {
        text: `DynamicsProcessing+LoudnessEnhancer 已啟用（${detailLabel}）`,
        isError: false,
      };
    case "dynamics":
      return {
        text: `DynamicsProcessing 已啟用（${detailLabel}）`,
        isError: false,
      };
    case "loudness":
      return {
        text: `LoudnessEnhancer 已啟用（${detailLabel}）`,
        isError: false,
      };
    case "off":
      return {
        text: `已停用（${modeLabel}）`,
        isError: false,
      };
    case "unavailable":
      return {
        text: "此裝置不支援音效增強",
        isError: true,
      };
    case "stale":
      return {
        text: `正在更新狀態（${modeLabel}）`,
        isError: false,
      };
    default:
      return {
        text: `${raw}（${modeLabel}）`,
        isError: false,
      };
  }
}

interface NativeAudioVolumeModule {
  applyMode?: (mode: string) => Promise<string>;
  release?: () => Promise<string | void>;
}

const getNativeModule = (): NativeAudioVolumeModule | undefined => {
  return (NativeModules as { AudioVolume?: NativeAudioVolumeModule } | undefined)?.AudioVolume;
};

let activePlaybackSessions = 0;
let audioVolumeCommandSeq = 0;
let audioVolumeCommandQueue: Promise<void> = Promise.resolve();

/**
 * 標記有播放元件（PlayScreen / LivePlayer）掛載，避免從直播切到設定頁後
 * 離開設定頁時誤釋放正在播放的 session 0 音效。
 */
export function acquireAudioVolumeSession(): void {
  activePlaybackSessions += 1;
}

/**
 * 播放元件卸載時遞減計數，僅在已無任何播放元件掛載時釋放原生音效。
 */
export async function releaseAudioVolumeSession(): Promise<void> {
  if (activePlaybackSessions > 0) {
    activePlaybackSessions -= 1;
  }
  if (activePlaybackSessions === 0) {
    await releaseAudioVolume();
  }
}

/**
 * 僅在目前無任何播放元件掛載時釋放原生音效（供設定頁 unmount 使用）。
 */
export async function releaseAudioVolumeIfIdle(): Promise<void> {
  if (activePlaybackSessions === 0) {
    await releaseAudioVolume();
  }
}

/**
 * 測試輔助：重設活躍播放計數與指令序列化佇列。
 */
export function __resetAudioVolumeSessionsForTest(): void {
  activePlaybackSessions = 0;
  audioVolumeCommandSeq = 0;
  audioVolumeCommandQueue = Promise.resolve();
}

/**
 * 將任意輸入正規化為合法音量模式；非法值回傳預設 "standard"。
 */
export function normalizeAudioVolumeMode(value: unknown): AudioVolumeMode {
  if (value === "off" || value === "standard" || value === "balanced" || value === "strong") {
    return value;
  }
  return DEFAULT_AUDIO_VOLUME_MODE;
}

/**
 * 確認並請求 Android `RECORD_AUDIO` 權限（供 Visualizer 量測播放響度）。
 * 非 Android 回傳 true；任何例外回傳 false 不拋錯。
 */
export async function ensureAudioVolumePermission(): Promise<boolean> {
  if (Platform.OS !== "android") {
    return true;
  }
  try {
    if (!PermissionsAndroid?.PERMISSIONS?.RECORD_AUDIO) {
      return false;
    }
    const alreadyGranted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
    );
    if (alreadyGranted) {
      return true;
    }
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      {
        title: "需要音訊量測權限",
        message: "僅量測播放響度以自動壓低廣告音量，不會錄音或上傳。",
        buttonPositive: "允許",
        buttonNegative: "取消",
      }
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/**
 * 套用音量增強／響度正規化模式。
 * 透過 promise chain 與單調遞增世代序號序列化 apply/release：
 * - 已被較新指令（apply/release）取代的排隊中 apply 直接略過，回傳 "stale"。
 * - 執行中回傳的舊序號結果亦回傳 "stale"，避免覆蓋新狀態。
 * - 原生模組不存在（iOS / Web / 測試環境）時回傳 "unavailable" 不拋錯；
 *   原生呼叫拋錯時回傳 "error"。
 */
export function applyAudioVolumeMode(mode: AudioVolumeMode): Promise<string> {
  const safeMode = normalizeAudioVolumeMode(mode);
  const seq = ++audioVolumeCommandSeq;

  const task = audioVolumeCommandQueue.then(async (): Promise<string> => {
    if (seq !== audioVolumeCommandSeq) {
      return "stale";
    }
    const nativeModule = getNativeModule();
    if (!nativeModule || typeof nativeModule.applyMode !== "function") {
      return "unavailable";
    }
    try {
      const result = await nativeModule.applyMode(safeMode);
      if (seq !== audioVolumeCommandSeq) {
        return "stale";
      }
      return typeof result === "string" ? result : "error";
    } catch {
      return seq !== audioVolumeCommandSeq ? "stale" : "error";
    }
  });

  audioVolumeCommandQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

/**
 * 釋放原生音訊效果，避免離開播放後影響其他 App。
 * 同步遞增世代序號使尚未執行的舊 apply 立即失效，並串接於 promise chain 確保順序正確。
 * 原生模組不存在或拋錯時靜默返回。
 */
export function releaseAudioVolume(): Promise<void> {
  const seq = ++audioVolumeCommandSeq;
  void seq;

  const task = audioVolumeCommandQueue.then(async (): Promise<void> => {
    const nativeModule = getNativeModule();
    if (!nativeModule || typeof nativeModule.release !== "function") {
      return;
    }
    try {
      await nativeModule.release();
    } catch {
      // 靜默處理，絕不阻斷退出播放
    }
  });

  audioVolumeCommandQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}
