import { NativeModules, PermissionsAndroid, Platform } from "react-native";
import { AUDIO_AGC_PARAMS } from "../agcController";
import {
  AUDIO_AGC_PARAMS as REEXPORTED_AUDIO_AGC_PARAMS,
  AUDIO_VOLUME_PARAMS,
  DEFAULT_AUDIO_VOLUME_MODE,
  __resetAudioVolumeSessionsForTest,
  acquireAudioVolumeSession,
  applyAudioVolumeMode,
  ensureAudioVolumePermission,
  formatAudioVolumeStatus,
  normalizeAudioVolumeMode,
  releaseAudioVolume,
  releaseAudioVolumeIfIdle,
  releaseAudioVolumeSession,
} from "../audioVolume";

describe("audioVolume service", () => {
  const originalAudioVolume = (NativeModules as Record<string, unknown>).AudioVolume;

  beforeEach(() => {
    __resetAudioVolumeSessionsForTest();
  });

  afterEach(() => {
    __resetAudioVolumeSessionsForTest();
    if (originalAudioVolume === undefined) {
      delete (NativeModules as Record<string, unknown>).AudioVolume;
    } else {
      (NativeModules as Record<string, unknown>).AudioVolume = originalAudioVolume;
    }
    jest.restoreAllMocks();
  });

  it("exposes expected v15 strong-compression single-source-of-truth parameters for standard and strong modes", () => {
    expect(DEFAULT_AUDIO_VOLUME_MODE).toBe("standard");

    expect(AUDIO_VOLUME_PARAMS.standard).toEqual({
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
    });

    expect(AUDIO_VOLUME_PARAMS.strong).toEqual({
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
    });
  });

  it("re-exports single-source-of-truth AUDIO_AGC_PARAMS identical to agcController", () => {
    expect(REEXPORTED_AUDIO_AGC_PARAMS).toBe(AUDIO_AGC_PARAMS);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.standard.targetRmsDb).toBe(-16);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.strong.targetRmsDb).toBe(-13);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.standard.gainMinDb).toBe(-20);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.standard.gainMaxDb).toBe(0);
  });

  it("formatAudioVolumeStatus maps v16 AGC status strings and keeps legacy compatibility", () => {
    expect(formatAudioVolumeStatus("standard", "dynamics+agc@session")).toEqual({
      text: "DynamicsProcessing＋動態壓制已啟用（播放器 session，標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "dynamics+agc@session")).toEqual({
      text: "DynamicsProcessing＋動態壓制已啟用（播放器 session，強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "dynamics@session|agc-denied")).toEqual({
      text: "DynamicsProcessing 已啟用（播放器 session，標準 +16dB；動態壓制未授權，點選標準/強以授權）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "dynamics@session|agc-unavailable")).toEqual({
      text: "DynamicsProcessing 已啟用（播放器 session，標準 +16dB；動態壓制不可用）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "dynamics@global|agc-unavailable")).toEqual({
      text: "DynamicsProcessing 已啟用（全域混音，可能不作用，強 +20dB；動態壓制不可用）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "loudness@session|agc-unavailable")).toEqual({
      text: "LoudnessEnhancer 已啟用（播放器 session，標準 +16dB；動態壓制不可用）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "loudness@global|agc-unavailable")).toEqual({
      text: "LoudnessEnhancer 已啟用（全域混音，可能不作用，強 +20dB；動態壓制不可用）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("off", "dynamics+agc@session")).toEqual({
      text: "已關閉（使用影片原始音量）",
      isError: false,
    });
  });

  it("ensureAudioVolumePermission handles non-android, already granted, prompt, denied, and errors", async () => {
    const originalOs = Platform.OS;
    const setOs = (os: typeof Platform.OS) => {
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
    };

    try {
      setOs("ios");
      await expect(ensureAudioVolumePermission()).resolves.toBe(true);

      setOs("android");
      const checkSpy = jest.spyOn(PermissionsAndroid, "check");
      const requestSpy = jest.spyOn(PermissionsAndroid, "request");

      checkSpy.mockResolvedValueOnce(true);
      await expect(ensureAudioVolumePermission()).resolves.toBe(true);
      expect(requestSpy).not.toHaveBeenCalled();

      checkSpy.mockResolvedValueOnce(false);
      requestSpy.mockResolvedValueOnce(PermissionsAndroid.RESULTS.GRANTED);
      await expect(ensureAudioVolumePermission()).resolves.toBe(true);
      expect(requestSpy).toHaveBeenCalledTimes(1);

      checkSpy.mockResolvedValueOnce(false);
      requestSpy.mockResolvedValueOnce(PermissionsAndroid.RESULTS.DENIED);
      await expect(ensureAudioVolumePermission()).resolves.toBe(false);

      checkSpy.mockRejectedValueOnce(new Error("permission crash"));
      await expect(ensureAudioVolumePermission()).resolves.toBe(false);
    } finally {
      setOs(originalOs);
    }
  });

  it("formatAudioVolumeStatus maps all native effect status strings to human-readable text", () => {
    expect(formatAudioVolumeStatus("off", "dynamics+loudness")).toEqual({
      text: "已關閉（使用影片原始音量）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "dynamics+loudness")).toEqual({
      text: "DynamicsProcessing+LoudnessEnhancer 已啟用（標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "dynamics+loudness@session")).toEqual({
      text: "DynamicsProcessing+LoudnessEnhancer 已啟用（播放器 session，標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "dynamics+loudness@global")).toEqual({
      text: "DynamicsProcessing+LoudnessEnhancer 已啟用（全域混音，可能不作用，強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "dynamics")).toEqual({
      text: "DynamicsProcessing 已啟用（強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "dynamics@session")).toEqual({
      text: "DynamicsProcessing 已啟用（播放器 session，標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "dynamics@global")).toEqual({
      text: "DynamicsProcessing 已啟用（全域混音，可能不作用，強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "loudness")).toEqual({
      text: "LoudnessEnhancer 已啟用（標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "loudness@session")).toEqual({
      text: "LoudnessEnhancer 已啟用（播放器 session，強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "loudness@global")).toEqual({
      text: "LoudnessEnhancer 已啟用（全域混音，可能不作用，標準 +16dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("strong", "off")).toEqual({
      text: "已停用（強 +20dB）",
      isError: false,
    });

    expect(formatAudioVolumeStatus("standard", "unavailable")).toEqual({
      text: "此裝置不支援音效增強",
      isError: true,
    });

    expect(formatAudioVolumeStatus("standard", "error:dp=fail;le=denied")).toEqual({
      text: "啟用失敗（dp=fail;le=denied）",
      isError: true,
    });

    expect(formatAudioVolumeStatus("standard", "error:dp=fail@session")).toEqual({
      text: "啟用失敗（dp=fail@session）",
      isError: true,
    });

    expect(formatAudioVolumeStatus("standard", "error")).toEqual({
      text: "啟用失敗（未知錯誤）",
      isError: true,
    });

    expect(formatAudioVolumeStatus("standard", null)).toEqual({
      text: "尚未檢測（開啟設定或播放後自動啟用）",
      isError: false,
    });
  });

  it("normalizeAudioVolumeMode returns valid modes and falls back to standard for invalid values", () => {
    expect(normalizeAudioVolumeMode("off")).toBe("off");
    expect(normalizeAudioVolumeMode("standard")).toBe("standard");
    expect(normalizeAudioVolumeMode("strong")).toBe("strong");

    expect(normalizeAudioVolumeMode(undefined)).toBe("standard");
    expect(normalizeAudioVolumeMode(null)).toBe("standard");
    expect(normalizeAudioVolumeMode("")).toBe("standard");
    expect(normalizeAudioVolumeMode("STANDARD")).toBe("standard");
    expect(normalizeAudioVolumeMode("max")).toBe("standard");
    expect(normalizeAudioVolumeMode(123)).toBe("standard");
    expect(normalizeAudioVolumeMode({})).toBe("standard");
  });

  it("resolves 'unavailable' and does not throw when native module is absent", async () => {
    delete (NativeModules as Record<string, unknown>).AudioVolume;

    await expect(applyAudioVolumeMode("standard")).resolves.toBe("unavailable");
    await expect(applyAudioVolumeMode("strong")).resolves.toBe("unavailable");
    await expect(applyAudioVolumeMode("off")).resolves.toBe("unavailable");
    await expect(releaseAudioVolume()).resolves.toBeUndefined();
  });

  it("forwards normalized mode to native module and guards native errors", async () => {
    const applyMode = jest.fn().mockResolvedValue("dynamics+loudness");
    const release = jest.fn().mockResolvedValue("off");
    (NativeModules as Record<string, unknown>).AudioVolume = { applyMode, release };

    await expect(applyAudioVolumeMode("strong")).resolves.toBe("dynamics+loudness");
    expect(applyMode).toHaveBeenCalledWith("strong");

    await expect(applyAudioVolumeMode("invalid" as any)).resolves.toBe("dynamics+loudness");
    expect(applyMode).toHaveBeenLastCalledWith("standard");

    await expect(releaseAudioVolume()).resolves.toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);

    applyMode.mockRejectedValueOnce(new Error("native crash"));
    await expect(applyAudioVolumeMode("standard")).resolves.toBe("error");

    release.mockRejectedValueOnce(new Error("release fail"));
    await expect(releaseAudioVolume()).resolves.toBeUndefined();
  });

  it("releases session 0 only when no playback session is active", async () => {
    const release = jest.fn().mockResolvedValue("off");
    (NativeModules as Record<string, unknown>).AudioVolume = { release };

    // Idle settings unmount releases immediately
    await releaseAudioVolumeIfIdle();
    expect(release).toHaveBeenCalledTimes(1);

    // LivePlayer mounted -> settings unmount must NOT release
    acquireAudioVolumeSession();
    await releaseAudioVolumeIfIdle();
    expect(release).toHaveBeenCalledTimes(1);

    // Second player mounted -> releasing first must NOT release
    acquireAudioVolumeSession();
    await releaseAudioVolumeSession();
    expect(release).toHaveBeenCalledTimes(1);

    // Last player unmounted -> releases cleanly
    await releaseAudioVolumeSession();
    expect(release).toHaveBeenCalledTimes(2);
  });

  describe("command sequence & promise chain serialization (v18)", () => {
    it("serializes in-flight apply followed by release and marks late apply result as stale", async () => {
      const events: string[] = [];
      let resolveApply!: (value: string) => void;

      const applyMode = jest.fn(
        (mode: string) =>
          new Promise<string>((resolve) => {
            events.push(`apply:${mode}:start`);
            resolveApply = (val) => {
              events.push(`apply:${mode}:end`);
              resolve(val);
            };
          })
      );
      const release = jest.fn(async () => {
        events.push("release");
        return "off";
      });
      (NativeModules as Record<string, unknown>).AudioVolume = { applyMode, release };

      const pApply = applyAudioVolumeMode("standard");
      // Let microtask start native applyMode
      await Promise.resolve();
      expect(events).toEqual(["apply:standard:start"]);

      // Queue release while apply is still in flight
      const pRelease = releaseAudioVolume();
      await Promise.resolve();
      // Release must wait until in-flight apply settles (strict serialization)
      expect(events).toEqual(["apply:standard:start"]);

      resolveApply("dynamics+agc@session");
      const [applyRes] = await Promise.all([pApply, pRelease]);

      // Late apply result is marked stale, and release ran right after it
      expect(applyRes).toBe("stale");
      expect(events).toEqual(["apply:standard:start", "apply:standard:end", "release"]);
    });

    it("handles rapid apply A -> release -> apply B with correct ordering and final state = B", async () => {
      const calls: string[] = [];
      const applyMode = jest.fn(async (mode: string) => {
        calls.push(`apply:${mode}`);
        return `dynamics+agc@${mode}`;
      });
      const release = jest.fn(async () => {
        calls.push("release");
        return "off";
      });
      (NativeModules as Record<string, unknown>).AudioVolume = { applyMode, release };

      // Fired synchronously back-to-back
      const pA = applyAudioVolumeMode("standard");
      const pRel = releaseAudioVolume();
      const pB = applyAudioVolumeMode("strong");

      const [resA, , resB] = await Promise.all([pA, pRel, pB]);

      // A was superseded before starting -> skipped as stale; release ran before B; B is final
      expect(resA).toBe("stale");
      expect(resB).toBe("dynamics+agc@strong");
      expect(calls).toEqual(["release", "apply:strong"]);
    });

    it("handles in-flight apply A -> release -> apply B strictly in sequence without leaking A", async () => {
      const events: string[] = [];
      let resolveA!: (v: string) => void;

      const applyMode = jest.fn((mode: string) => {
        events.push(`apply:${mode}:start`);
        if (mode === "standard") {
          return new Promise<string>((resolve) => {
            resolveA = (v) => {
              events.push(`apply:${mode}:end`);
              resolve(v);
            };
          });
        }
        events.push(`apply:${mode}:end`);
        return Promise.resolve(`dynamics+agc@${mode}`);
      });
      const release = jest.fn(async () => {
        events.push("release");
        return "off";
      });
      (NativeModules as Record<string, unknown>).AudioVolume = { applyMode, release };

      const pA = applyAudioVolumeMode("standard");
      await Promise.resolve();
      const pRel = releaseAudioVolume();
      const pB = applyAudioVolumeMode("strong");

      resolveA("dynamics+agc@standard");
      const [resA, , resB] = await Promise.all([pA, pRel, pB]);

      expect(resA).toBe("stale");
      expect(resB).toBe("dynamics+agc@strong");
      expect(events).toEqual([
        "apply:standard:start",
        "apply:standard:end",
        "release",
        "apply:strong:start",
        "apply:strong:end",
      ]);
    });

    it("skips intermediate superseded apply calls and recovers queue after native rejection", async () => {
      const calls: string[] = [];
      const applyMode = jest
        .fn()
        .mockRejectedValueOnce(new Error("transient failure"))
        .mockImplementation(async (mode: string) => {
          calls.push(mode);
          return `dynamics@${mode}`;
        });
      (NativeModules as Record<string, unknown>).AudioVolume = { applyMode };

      // First call rejects -> queue must not break
      await expect(applyAudioVolumeMode("standard")).resolves.toBe("error");

      // Rapid burst -> only final call invokes native
      const p1 = applyAudioVolumeMode("standard");
      const p2 = applyAudioVolumeMode("strong");
      const p3 = applyAudioVolumeMode("standard");
      const results = await Promise.all([p1, p2, p3]);

      expect(results).toEqual(["stale", "stale", "dynamics@standard"]);
      expect(calls).toEqual(["standard"]);
    });
  });
});
