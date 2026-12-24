import { AUDIO_AGC_PARAMS, AgcController } from "../agcController";

function runConstantContent(
  controller: AgcController,
  contentRmsDb: number,
  durationMs: number
): { gainDb: number; outputDb: number; smoothedRmsDb: number | null } {
  const ticks = Math.round(durationMs / controller.params.tickIntervalMs);
  for (let i = 0; i < ticks; i += 1) {
    const measured = contentRmsDb + controller.gainDb;
    controller.tick(measured);
  }
  return {
    gainDb: controller.gainDb,
    outputDb: contentRmsDb + controller.gainDb,
    smoothedRmsDb: controller.smoothedRmsDb,
  };
}

describe("AgcController (closed-loop post-effect simulation, 50ms tick)", () => {
  it("exposes single-source-of-truth AGC parameters matching spec", () => {
    expect(AUDIO_AGC_PARAMS.standard.targetRmsDb).toBe(-16);
    expect(AUDIO_AGC_PARAMS.strong.targetRmsDb).toBe(-13);

    for (const mode of ["standard", "strong"] as const) {
      const p = AUDIO_AGC_PARAMS[mode];
      expect(p.deadbandDb).toBe(1.0);
      expect(p.attackStepMaxDb).toBe(1.5);
      expect(p.releaseFastStepDb).toBe(0.15);
      expect(p.releaseSlowStepDb).toBe(0.06);
      expect(p.releaseFastMarginDb).toBe(4.0);
      expect(p.silenceGateDb).toBe(-40);
      expect(p.gainMinDb).toBe(-20);
      expect(p.gainMaxDb).toBe(0);
      expect(p.smoothAttackAlpha).toBe(0.6);
      expect(p.smoothReleaseAlpha).toBe(0.08);
      expect(p.tickIntervalMs).toBe(50);
    }
  });

  it("1. dialogue -17dB (standard) stays stable with gain >= -1 over 2s", () => {
    const agc = new AgcController("standard");
    const res = runConstantContent(agc, -17, 2000);
    expect(res.gainDb).toBeGreaterThanOrEqual(-1);
    expect(res.gainDb).toBe(0);
  });

  it("2. ad step to -9dB ducks <= -4dB within 300ms and settles within target -16 ± 2.5 at 1.5s", () => {
    const agc = new AgcController("standard");
    runConstantContent(agc, -17, 2000);

    const at300ms = runConstantContent(agc, -9, 300);
    expect(at300ms.gainDb).toBeLessThanOrEqual(-4);

    const at1500ms = runConstantContent(agc, -9, 1200);
    expect(at1500ms.outputDb).toBeGreaterThanOrEqual(-16 - 2.5);
    expect(at1500ms.outputDb).toBeLessThanOrEqual(-16 + 2.5);
    expect(at1500ms.outputDb).toBeCloseTo(-15, 2);
  });

  it("3. after ad ends back to dialogue -17dB, gain recovers to >= -1 within 4s", () => {
    const agc = new AgcController("standard");
    runConstantContent(agc, -17, 2000);
    const afterAd = runConstantContent(agc, -9, 1500);
    expect(afterAd.gainDb).toBeCloseTo(-6, 2);

    // Supervisor tuning: fast release 3 dB/s + slow release 1 dB/s recovers within 2-4s.
    const at4s = runConstantContent(agc, -17, 4000);
    expect(at4s.gainDb).toBeGreaterThan(afterAd.gainDb);
    expect(at4s.gainDb).toBeGreaterThanOrEqual(-1);
  });

  it("4. silence -60dB for 3s freezes gain immediately (instant silence gate)", () => {
    const agc = new AgcController("standard");
    const beforeSilence = runConstantContent(agc, -7, 1500);
    expect(beforeSilence.gainDb).toBeCloseTo(-8, 2);

    // Track ticks until smoothed drops <= silenceGateDb (-40 dBFS) due to 0.08 slow EMA decay
    let gainAtGate: number | null = null;
    for (let i = 0; i < 60; i += 1) {
      agc.tick(-60 + agc.gainDb);
      if (gainAtGate === null && agc.smoothedRmsDb !== null && agc.smoothedRmsDb <= -40) {
        gainAtGate = agc.gainDb;
      }
    }

    expect(gainAtGate).not.toBeNull();
    // Strictly frozen (0 dB change) after entering silence gate
    expect(agc.gainDb - (gainAtGate as number)).toBe(0);
    // Instant-silence freeze: total drift over 3s of silence <= 0.5 dB
    expect(Math.abs(agc.gainDb - beforeSilence.gainDb)).toBeLessThanOrEqual(0.5);
  });

  it("5. extreme loud input never pushes gain below -20dB floor", () => {
    const agc = new AgcController("standard");
    const loud = runConstantContent(agc, -2, 5000);
    expect(loud.gainDb).toBeGreaterThanOrEqual(-20);
    expect(loud.gainDb).toBeCloseTo(-13, 2);

    const extreme = runConstantContent(agc, 10, 5000);
    expect(extreme.gainDb).toBe(-20);
  });

  it("6. strong mode (target -13dB) settles ad step -6dB within -13 ± 2.5", () => {
    const agc = new AgcController("strong");
    runConstantContent(agc, -14, 2000);

    const at1500ms = runConstantContent(agc, -6, 1500);
    expect(at1500ms.outputDb).toBeGreaterThanOrEqual(-13 - 2.5);
    expect(at1500ms.outputDb).toBeLessThanOrEqual(-13 + 2.5);
    expect(at1500ms.outputDb).toBeCloseTo(-12, 2);
  });

  it("7. reset restores gainDb=0 and smoothedRmsDb=null", () => {
    const agc = new AgcController("standard");
    runConstantContent(agc, -9, 1500);
    expect(agc.gainDb).toBeLessThan(0);
    expect(agc.smoothedRmsDb).not.toBeNull();

    agc.reset();
    expect(agc.gainDb).toBe(0);
    expect(agc.smoothedRmsDb).toBeNull();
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
