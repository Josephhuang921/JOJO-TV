import {
  AUDIO_AGC_PARAMS,
  AgcController,
  estimateMbcEffectiveRatio,
  simulateMbcStaticOutput,
} from "../agcController";
import { AUDIO_VOLUME_PARAMS } from "../audioVolume";

interface MbcSimSummary {
  gainDb: number;
  outputDb: number;
  smoothedRmsDb: number | null;
  minGainDb: number;
  maxGainDb: number;
  signFlips: number;
}

function runMbcConstantContent(
  controller: AgcController,
  rawInputRmsDb: number,
  durationMs: number,
  delayTicks = 0
): MbcSimSummary {
  const p = controller.params;
  const ticks = Math.round(durationMs / p.tickIntervalMs);
  const gainQueue = Array(delayTicks).fill(controller.gainDb);

  let minGainDb = Infinity;
  let maxGainDb = -Infinity;
  let signFlips = 0;
  let prevDelta = 0;

  for (let i = 0; i < ticks; i += 1) {
    const appliedGain = delayTicks > 0 ? (gainQueue.shift() as number) : controller.gainDb;
    const measured = simulateMbcStaticOutput(rawInputRmsDb, p) + appliedGain;
    const prevGain = controller.gainDb;
    controller.tick(measured);
    const delta = controller.gainDb - prevGain;
    if (delta * prevDelta < 0) {
      signFlips += 1;
    }
    if (delta !== 0) {
      prevDelta = delta;
    }
    if (delayTicks > 0) {
      gainQueue.push(controller.gainDb);
    }
    if (controller.gainDb < minGainDb) minGainDb = controller.gainDb;
    if (controller.gainDb > maxGainDb) maxGainDb = controller.gainDb;
  }

  return {
    gainDb: controller.gainDb,
    outputDb: simulateMbcStaticOutput(rawInputRmsDb, p) + controller.gainDb,
    smoothedRmsDb: controller.smoothedRmsDb,
    minGainDb,
    maxGainDb,
    signFlips,
  };
}

describe("AgcController (closed-loop MBC+Limiter static model simulation, 50ms tick)", () => {
  it("exposes single-source-of-truth AGC & MBC parameters matching AUDIO_VOLUME_PARAMS", () => {
    expect(AUDIO_AGC_PARAMS.standard.targetRmsDb).toBe(-16);
    expect(AUDIO_AGC_PARAMS.balanced.targetRmsDb).toBe(-16);
    expect(AUDIO_AGC_PARAMS.strong.targetRmsDb).toBe(-13);

    for (const mode of ["standard", "balanced", "strong"] as const) {
      const agcP = AUDIO_AGC_PARAMS[mode];
      const volP = AUDIO_VOLUME_PARAMS[mode];
      expect(agcP.deadbandDb).toBe(1.0);
      expect(agcP.attackStepMaxDb).toBe(2.0);
      expect(agcP.releaseFastStepDb).toBe(0.15);
      expect(agcP.releaseSlowStepDb).toBe(0.06);
      expect(agcP.releaseFastMarginDb).toBe(4.0);
      expect(agcP.silenceGateDb).toBe(-40);
      expect(agcP.silenceFreezeMaxMs).toBe(5000);
      expect(agcP.silenceRecoveryStepDb).toBe(0.06);
      expect(agcP.sourceChangeRecoveryStepDb).toBe(0.25);
      expect(agcP.gainMinDb).toBe(-20);
      expect(agcP.gainMaxDb).toBe(0);
      expect(agcP.smoothAttackAlpha).toBe(0.6);
      expect(agcP.smoothReleaseAlpha).toBe(0.08);
      expect(agcP.tickIntervalMs).toBe(50);

      // MBC & Limiter parameters must mirror AUDIO_VOLUME_PARAMS
      expect(agcP.mbcThresholdDb).toBe(volP.mbcThresholdDb);
      expect(agcP.mbcRatio).toBe(volP.mbcRatio);
      expect(agcP.mbcKneeWidthDb).toBe(volP.mbcKneeWidthDb);
      expect(agcP.mbcPostGainDb).toBe(volP.mbcPostGainDb);
      expect(agcP.limiterThresholdDb).toBe(volP.limiterThresholdDb);
      expect(agcP.limiterRatio).toBe(volP.limiterRatio);
    }
  });

  it("estimateMbcEffectiveRatio matches below-knee, soft-knee, above-knee, and limiter slopes", () => {
    const p = AUDIO_AGC_PARAMS.standard;
    // Below knee (u = -45 => y = -22): slope 1:1 -> effectiveRatio = 1
    expect(estimateMbcEffectiveRatio(simulateMbcStaticOutput(-45, p), p)).toBeCloseTo(1.0, 4);
    // Mid knee (u = -38 => slope = (1 + 1/12)/2 = 13/24): effectiveRatio = 24/13 ≈ 1.846
    const midKneeRatio = estimateMbcEffectiveRatio(simulateMbcStaticOutput(-38, p), p);
    expect(midKneeRatio).toBeGreaterThan(1.5);
    expect(midKneeRatio).toBeLessThan(2.5);
    expect(midKneeRatio).toBeCloseTo(24 / 13, 3);
    // Above knee (u = -21 => y = -13.58): effectiveRatio = mbcRatio = 12
    expect(estimateMbcEffectiveRatio(simulateMbcStaticOutput(-21, p), p)).toBeCloseTo(12.0, 4);
    // Above limiter (-2 dBFS > -3.5): effectiveRatio = mbcRatio * limiterRatio = 240
    expect(estimateMbcEffectiveRatio(-2.0, p)).toBeCloseTo(240.0, 4);
  });

  it("1. standard mode: dialogue -37dBFS stays near target with gain=0", () => {
    const agc = new AgcController("standard");
    const res = runMbcConstantContent(agc, -37, 2000);
    expect(res.gainDb).toBe(0);
    expect(res.outputDb).toBeGreaterThanOrEqual(-17);
    expect(res.outputDb).toBeLessThanOrEqual(-15);
  });

  it("2. standard mode with MBC: ad step -18dBFS ducks fast without oscillation or overshoot", () => {
    const agc = new AgcController("standard");
    runMbcConstantContent(agc, -37, 2000);

    const at300ms = runMbcConstantContent(agc, -18, 300);
    // 1:1 post-MBC gain matches true output excess (-13.33 - (-15) = -1.67 dB) directly
    expect(at300ms.gainDb).toBeLessThanOrEqual(-1.5);

    const at1500ms = runMbcConstantContent(agc, -18, 1200);
    expect(at1500ms.outputDb).toBeGreaterThanOrEqual(-16 - 1.5);
    expect(at1500ms.outputDb).toBeLessThanOrEqual(-16 + 1.5);
    expect(at1500ms.signFlips).toBe(0);
    // No over-ducking overshoot (minGain == endGain)
    expect(Math.abs(at1500ms.gainDb - at1500ms.minGainDb)).toBeLessThanOrEqual(0.1);
  });

  it("3. standard mode with MBC (v16 real ffmpeg levels -28/-21): ad settles & dialogue stays inside deadband", () => {
    const agc = new AgcController("standard");
    // Baseline dialogue -28 dBFS settles around target+deadband (-15 dBFS)
    const base = runMbcConstantContent(agc, -28, 3000);
    expect(base.outputDb).toBeGreaterThanOrEqual(-16.5);
    expect(base.outputDb).toBeLessThanOrEqual(-14.8);

    // Ad -21 dBFS ducks cleanly 1:1 with 0 oscillation even with 2-tick (100ms) pipeline latency
    const ad = runMbcConstantContent(agc, -21, 3000, 2);
    expect(ad.outputDb).toBeGreaterThanOrEqual(-16.5);
    expect(ad.outputDb).toBeLessThanOrEqual(-14.8);
    expect(ad.signFlips).toBe(0);

    // Back to dialogue -28 dBFS: stays cleanly within [-17.5, -15] without oscillation
    const at4s = runMbcConstantContent(agc, -28, 4000, 2);
    expect(at4s.gainDb).toBeGreaterThanOrEqual(ad.gainDb);
    expect(at4s.outputDb).toBeGreaterThanOrEqual(-17.5);
    expect(at4s.outputDb).toBeLessThanOrEqual(-15);
    expect(at4s.signFlips).toBe(0);
  });

  it("4. fluctuating ad (-16/-24 dBFS) with MBC stays stable without pumping", () => {
    const agc = new AgcController("standard");
    const p = agc.params;
    const gains: number[] = [];
    for (let i = 0; i < 120; i += 1) {
      const rawIn = Math.floor(i / 4) % 2 === 0 ? -16 : -24;
      const y = simulateMbcStaticOutput(rawIn, p) + agc.gainDb;
      agc.tick(y);
      gains.push(agc.gainDb);
    }
    const steady = gains.slice(60);
    const span = Math.max(...steady) - Math.min(...steady);
    expect(span).toBeLessThan(0.5);
  });

  it("5. silence freezes gain for up to 5s (no pause pumping), then slowly recovers toward 0 after cap", () => {
    const agc = new AgcController("standard");
    // Feed a sustained loud post-MBC signal (-3 dBFS) so 1:1 gain ducks below -10 dB
    for (let i = 0; i < 60; i += 1) {
      agc.tick(-3 + agc.gainDb);
    }
    const afterAdGain = agc.gainDb;
    expect(afterAdGain).toBeLessThan(-10);

    // 3s silence: strictly frozen (0 dB drift -> prevents dialogue-pause pumping)
    for (let i = 0; i < 60; i += 1) {
      agc.tick(-60);
    }
    expect(agc.gainDb).toBe(afterAdGain);

    // Up to 5s (100 ticks total): still frozen at exact freeze cap
    for (let i = 0; i < 40; i += 1) {
      agc.tick(-60);
    }
    expect(agc.gainDb).toBe(afterAdGain);

    // Next 10s of silence (beyond 5s cap): gently recovers at ~1.2 dB/s (not instant jump)
    for (let i = 0; i < 200; i += 1) {
      agc.tick(-60);
    }
    expect(agc.gainDb).toBeGreaterThan(afterAdGain + 5);
    expect(agc.gainDb).toBeLessThanOrEqual(0);

    // Another 10s of silence: reaches neutral 0 dB cleanly
    for (let i = 0; i < 200; i += 1) {
      agc.tick(-60);
    }
    expect(agc.gainDb).toBe(0);
  });

  it("6. source/episode change preserves gain (no instant jump) and slowly recovers during quiet intro", () => {
    const agc = new AgcController("standard");
    // Feed a sustained loud post-MBC signal (-3 dBFS) so 1:1 gain ducks below -10 dB
    for (let i = 0; i < 60; i += 1) {
      agc.tick(-3 + agc.gainDb);
    }
    const afterAdGain = agc.gainDb;
    expect(afterAdGain).toBeLessThan(-10);

    // Episode/source switch
    agc.onSourceChange();
    // Immediate gain is preserved (no sudden jump to 0 dB)
    expect(agc.gainDb).toBe(afterAdGain);
    expect(agc.smoothedRmsDb).toBeNull();
    expect(agc.sourceChangeRecovering).toBe(true);

    // First tick of quiet intro: moves by at most sourceChangeRecoveryStepDb (0.1 dB), not instant jump
    agc.tick(-60);
    expect(agc.gainDb - afterAdGain).toBeCloseTo(0.25, 4);

    // Over 3s of quiet intro: smoothly ramps up (0.25 dB/tick, capped at 0 dB)
    for (let i = 0; i < 59; i += 1) {
      agc.tick(-60);
    }
    expect(agc.gainDb).toBeCloseTo(Math.min(0, afterAdGain + 15.0), 2);
    expect(agc.gainDb).toBeLessThanOrEqual(0);

    // If new episode suddenly starts with a loud ad (-1 dBFS post-MBC), immediately cancels recovery and ducks
    for (let i = 0; i < 30; i += 1) {
      agc.tick(-1 + agc.gainDb);
    }
    expect(agc.sourceChangeRecovering).toBe(false);
    expect(agc.gainDb).toBeLessThan(afterAdGain + 6.0);
  });

  it("7. strong mode with MBC (target -13dB): ad settles without oscillation", () => {
    const agc = new AgcController("strong");
    runMbcConstantContent(agc, -28, 3000);

    const ad = runMbcConstantContent(agc, -21, 3000);
    expect(ad.outputDb).toBeGreaterThanOrEqual(-13 - 2.0);
    expect(ad.outputDb).toBeLessThanOrEqual(-13 + 2.0);
    expect(ad.signFlips).toBe(0);

    const rec4s = runMbcConstantContent(agc, -28, 4000);
    expect(rec4s.gainDb).toBeGreaterThanOrEqual(ad.gainDb);
    expect(rec4s.outputDb).toBeGreaterThanOrEqual(-14.5);
    expect(rec4s.signFlips).toBe(0);
  });

  it("7b. balanced mode with MBC (target -16dB, knee 12dB, limiter -4.0dB): ad settles without oscillation", () => {
    const agc = new AgcController("balanced");
    expect(agc.params.mbcKneeWidthDb).toBe(12.0);
    expect(agc.params.limiterThresholdDb).toBe(-4.0);
    runMbcConstantContent(agc, -30, 3000);

    const ad = runMbcConstantContent(agc, -20, 3000);
    expect(ad.outputDb).toBeGreaterThanOrEqual(-16 - 1.5);
    expect(ad.outputDb).toBeLessThanOrEqual(-16 + 1.5);
    expect(ad.signFlips).toBe(0);

    const rec4s = runMbcConstantContent(agc, -30, 4000);
    expect(rec4s.gainDb).toBeGreaterThanOrEqual(ad.gainDb);
    expect(rec4s.outputDb).toBeGreaterThanOrEqual(-17.5);
    expect(rec4s.signFlips).toBe(0);
  });

  it("8. extreme loud post-MBC signal never pushes gain below -20dB floor", () => {
    const agc = new AgcController("standard");
    for (let i = 0; i < 100; i += 1) {
      agc.tick(10 + agc.gainDb);
    }
    expect(agc.gainDb).toBe(-20);
  });

  it("9. reset restores gainDb=0, smoothedRmsDb=null, silenceTicks=0, sourceChangeRecovering=false", () => {
    const agc = new AgcController("standard");
    runMbcConstantContent(agc, -18, 1500);
    agc.onSourceChange();
    agc.tick(-60);
    expect(agc.gainDb).toBeLessThan(0);
    expect(agc.silenceTicks).toBeGreaterThan(0);

    agc.reset();
    expect(agc.getState()).toEqual({
      gainDb: 0,
      smoothedRmsDb: null,
      silenceTicks: 0,
      sourceChangeRecovering: false,
    });
  });

  it("ignores non-finite inputs without corrupting state", () => {
    const agc = new AgcController("standard");
    agc.tick(-17);
    expect(agc.tick(NaN)).toBe(0);
    expect(agc.tick(Infinity)).toBe(0);
    expect(agc.tick(-Infinity)).toBe(0);
    expect(agc.smoothedRmsDb).toBe(-17);
  });
});
