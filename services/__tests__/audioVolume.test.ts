import fs from "fs";
import path from "path";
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

  it("exposes expected v15/v31 single-source-of-truth parameters for standard, balanced, and strong modes", () => {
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

    expect(AUDIO_VOLUME_PARAMS.balanced).toEqual({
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
    expect(REEXPORTED_AUDIO_AGC_PARAMS.balanced.targetRmsDb).toBe(-16);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.strong.targetRmsDb).toBe(-13);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.balanced.mbcKneeWidthDb).toBe(12);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.balanced.limiterThresholdDb).toBe(-4.0);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.standard.gainMinDb).toBe(-20);
    expect(REEXPORTED_AUDIO_AGC_PARAMS.standard.gainMaxDb).toBe(0);
  });

  it("keeps TS and Kotlin parameters in sync for standard, balanced, and strong modes (drift guard)", () => {
    const repoRoot = path.resolve(__dirname, "../..");
    const avKotlin = fs.readFileSync(
      path.join(repoRoot, "xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt"),
      "utf8"
    );
    const agcKotlin = fs.readFileSync(
      path.join(repoRoot, "xml/java/com/oriontv/audiovolume/AgcController.kt"),
      "utf8"
    );

    const parseModeParamsBlock = (src: string, constName: string): Record<string, number> => {
      const re = new RegExp(`private val ${constName} = ModeParams\\(([\\s\\S]*?)\\n\\s*\\)`);
      const match = src.match(re);
      expect(match).not.toBeNull();
      const body = match![1];
      const out: Record<string, number> = {};
      for (const line of body.split("\n")) {
        const kv = line.match(/^\s*(\w+)\s*=\s*(-?\d+(?:\.\d+)?)f?\s*,?\s*$/);
        if (kv) {
          out[kv[1]] = Number(kv[2]);
        }
      }
      return out;
    };

    const parseConst = (src: string, name: string): number => {
      const re = new RegExp(`const val ${name}\\s*=\\s*(-?\\d+(?:\\.\\d+)?)[fL]?`);
      const match = src.match(re);
      expect(match).not.toBeNull();
      return Number(match![1]);
    };

    expect(parseModeParamsBlock(avKotlin, "STANDARD_PARAMS")).toEqual(AUDIO_VOLUME_PARAMS.standard);
    expect(parseModeParamsBlock(avKotlin, "BALANCED_PARAMS")).toEqual(AUDIO_VOLUME_PARAMS.balanced);
    expect(parseModeParamsBlock(avKotlin, "STRONG_PARAMS")).toEqual(AUDIO_VOLUME_PARAMS.strong);

    for (const [mode, prefix] of [
      ["standard", "STANDARD"],
      ["balanced", "BALANCED"],
      ["strong", "STRONG"],
    ] as const) {
      const p = AUDIO_AGC_PARAMS[mode];
      expect(parseConst(agcKotlin, `${prefix}_TARGET_RMS_DB`)).toBe(p.targetRmsDb);
      expect(parseConst(agcKotlin, `${prefix}_MBC_THRESHOLD_DB`)).toBe(p.mbcThresholdDb);
      expect(parseConst(agcKotlin, `${prefix}_MBC_RATIO`)).toBe(p.mbcRatio);
      expect(parseConst(agcKotlin, `${prefix}_MBC_POST_GAIN_DB`)).toBe(p.mbcPostGainDb);
      expect(parseConst(agcKotlin, `${prefix}_MBC_KNEE_WIDTH_DB`)).toBe(p.mbcKneeWidthDb);
      expect(parseConst(agcKotlin, `${prefix}_LIMITER_THRESHOLD_DB`)).toBe(p.limiterThresholdDb);
      expect(parseConst(agcKotlin, "LIMITER_RATIO")).toBe(p.limiterRatio);
      expect(parseConst(agcKotlin, "DEADBAND_DB")).toBe(p.deadbandDb);
      expect(parseConst(agcKotlin, "ATTACK_STEP_MAX_DB")).toBe(p.attackStepMaxDb);
      expect(parseConst(agcKotlin, "RELEASE_FAST_STEP_DB")).toBe(p.releaseFastStepDb);
      expect(parseConst(agcKotlin, "RELEASE_SLOW_STEP_DB")).toBe(p.releaseSlowStepDb);
      expect(parseConst(agcKotlin, "RELEASE_FAST_MARGIN_DB")).toBe(p.releaseFastMarginDb);
      expect(parseConst(agcKotlin, "SILENCE_GATE_DB")).toBe(p.silenceGateDb);
      expect(parseConst(agcKotlin, "SILENCE_FREEZE_MAX_MS")).toBe(p.silenceFreezeMaxMs);
      expect(parseConst(agcKotlin, "SILENCE_RECOVERY_STEP_DB")).toBe(p.silenceRecoveryStepDb);
      expect(parseConst(agcKotlin, "SOURCE_CHANGE_RECOVERY_STEP_DB")).toBe(p.sourceChangeRecoveryStepDb);
      expect(parseConst(agcKotlin, "GAIN_MIN_DB")).toBe(p.gainMinDb);
      expect(parseConst(agcKotlin, "GAIN_MAX_DB")).toBe(p.gainMaxDb);
      expect(parseConst(agcKotlin, "SMOOTH_ATTACK_ALPHA")).toBe(p.smoothAttackAlpha);
      expect(parseConst(agcKotlin, "SMOOTH_RELEASE_ALPHA")).toBe(p.smoothReleaseAlpha);
      expect(parseConst(agcKotlin, "TICK_INTERVAL_MS")).toBe(p.tickIntervalMs);
    }
  });

  it("enforces native audio session timing, rebind on load/change, and release guards (v33)", () => {
    const repoRoot = path.resolve(__dirname, "../..");
    const playSrc = fs.readFileSync(path.join(repoRoot, "app/play.tsx"), "utf8");
    const npKt = fs.readFileSync(
      path.join(repoRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerController.kt"),
      "utf8"
    );
    const avKt = fs.readFileSync(
      path.join(repoRoot, "xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt"),
      "utf8"
    );

    // PlayScreen defers non-off apply until native load(), rebinds on load().then() with 1x @global retry,
    // listens to onAudioSessionChanged, and clears retry timer on unmount.
    expect(playSrc).toContain('if (isNativeEngine && audioVolumeMode !== "off" && !nativeAudioBoundOnceRef.current)');
    expect(playSrc).toContain('applyNativeAudioVolume("native_load", true, playbackAttemptId)');
    expect(playSrc).toContain('result.includes("@global")');
    expect(playSrc).toContain("onAudioSessionChanged");
    expect(playSrc).toContain("clearNativeAudioRetryTimer()");

    // NativePlayerController emits session change event & resets activeAudioSessionId to 0 on release.
    expect(npKt).toContain("override fun onAudioSessionIdChanged(audioSessionId: Int)");
    expect(npKt).toContain("syncAudioSessionId(exo.audioSessionId, emit = true)");
    expect(npKt).toContain('const val EVENT_AUDIO_SESSION = "OrionNativePlayerAudioSession"');
    expect(npKt).toMatch(/private fun releaseInternal\(\)[\s\S]*?activeAudioSessionId = 0/);

    // AudioVolumeModule stops old AGC and releases prior DP/LE before rebinding to new session.
    expect(avKt).toContain("Session transition $prevSessionId -> $safeSessionId");
    const applyBlock = avKt.slice(
      avKt.indexOf("private fun applyActiveParamsLocked("),
      avKt.indexOf("private fun hasRecordAudioPermission(")
    );
    expect(applyBlock.indexOf("stopAgcLocked(")).toBeLessThan(applyBlock.indexOf("releaseEffectsLocked()"));
    expect(applyBlock.indexOf("releaseEffectsLocked()")).toBeLessThan(
      applyBlock.indexOf("tryApplyDynamicsProcessingLocked(")
    );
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
