const mockStorage = new Map<string, string>();

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
  },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  MAX_FUTURE_TIMESTAMP_DRIFT_MS,
  MAX_SOURCE_HEALTH_ENTRIES,
  SOURCE_HEALTH_STORAGE_KEY,
  SourceHealthMap,
  SourceHealthRecord,
  _resetSourceHealthMemoryCache,
  applyDecay,
  buildHealthSnapshot,
  clampFutureTimestamp,
  computeHealthScore,
  loadSourceHealth,
  pruneHealthMap,
  recordSourceFailure,
  recordSourceSuccess,
  resetSourceHealth,
  sortBySourceHealth,
} from "../sourceHealth";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24, 0, 0, 0);

const makeRecord = (overrides: Partial<SourceHealthRecord> = {}): SourceHealthRecord => ({
  source: "src1",
  sourceName: "來源一",
  success: 0,
  failure: 0,
  sslFailure: 0,
  networkFailure: 0,
  otherFailure: 0,
  totalLatencyMs: 0,
  latencySamples: 0,
  lastSuccessAt: null,
  lastFailureAt: null,
  updatedAt: NOW,
  ...overrides,
});

describe("sourceHealth pure core", () => {
  it("returns null score for cold start / insufficient samples (< 3)", () => {
    expect(computeHealthScore(undefined, NOW)).toBeNull();
    expect(computeHealthScore(makeRecord({ success: 2, failure: 0 }), NOW)).toBeNull();
    expect(computeHealthScore(makeRecord({ success: 1, failure: 1.9 }), NOW)).toBeNull();
  });

  it("applies 14-day half-life exponential decay to counts and latency together", () => {
    const rec = makeRecord({
      success: 8,
      failure: 4,
      sslFailure: 2,
      networkFailure: 2,
      otherFailure: 0,
      totalLatencyMs: 24000,
      latencySamples: 8,
      updatedAt: NOW - 14 * DAY_MS,
    });
    const decayed = applyDecay(rec, NOW);
    expect(decayed.success).toBeCloseTo(4, 5);
    expect(decayed.failure).toBeCloseTo(2, 5);
    expect(decayed.sslFailure).toBeCloseTo(1, 5);
    expect(decayed.networkFailure).toBeCloseTo(1, 5);
    expect(decayed.totalLatencyMs).toBeCloseTo(12000, 5);
    expect(decayed.latencySamples).toBeCloseTo(4, 5);
    // Average latency remains unchanged by synchronized decay
    expect(decayed.totalLatencyMs / decayed.latencySamples).toBeCloseTo(3000, 5);
    expect(decayed.updatedAt).toBe(NOW);

    // Future/same timestamp does not decay
    const sameTime = applyDecay(rec, rec.updatedAt - 1000);
    expect(sameTime.success).toBe(8);
  });

  it("computes transparent 0-100 score with log-linear latency factor", () => {
    // 100% success, latency <= 3000ms -> 70 + 30 = 100
    expect(
      computeHealthScore(
        makeRecord({ success: 5, totalLatencyMs: 10000, latencySamples: 5 }),
        NOW
      )
    ).toBeCloseTo(100, 5);

    // 100% success, latency >= 20000ms -> 70 + 0 = 70
    expect(
      computeHealthScore(
        makeRecord({ success: 5, totalLatencyMs: 125000, latencySamples: 5 }),
        NOW
      )
    ).toBeCloseTo(70, 5);

    // 100% success, no latency samples -> latencyFactor 0.5 -> 70 + 15 = 85
    expect(computeHealthScore(makeRecord({ success: 5 }), NOW)).toBeCloseTo(85, 5);

    // 0% success, latency 25000ms -> 0
    expect(
      computeHealthScore(
        makeRecord({ failure: 5, totalLatencyMs: 125000, latencySamples: 5 }),
        NOW
      )
    ).toBeCloseTo(0, 5);

    // Midpoint in log space: sqrt(3000 * 20000) ~= 7745.97ms -> latencyFactor 0.5
    const geoMean = Math.sqrt(3000 * 20000);
    expect(
      computeHealthScore(
        makeRecord({
          success: 3,
          failure: 3,
          totalLatencyMs: geoMean * 3,
          latencySamples: 3,
        }),
        NOW
      )
    ).toBeCloseTo(50, 4);
  });

  it("sorts stably with cold start preserving original order and enabled=false returning original", () => {
    const items = [
      { source: "a", source_name: "來源A" },
      { source: "b", source_name: "來源B" },
      { source: "c", source_name: "來源C" },
    ];

    // Cold start -> all neutral 50 -> exact original order
    expect(sortBySourceHealth(items, {}, { enabled: true, adFilterEnabled: false, now: NOW }).map((i) => i.source)).toEqual([
      "a",
      "b",
      "c",
    ]);

    const healthMap: SourceHealthMap = {
      a: makeRecord({ source: "a", failure: 5, updatedAt: NOW }), // score ~15
      b: makeRecord({ source: "b", success: 5, totalLatencyMs: 10000, latencySamples: 5, updatedAt: NOW }), // score 100
      c: makeRecord({ source: "c", success: 1, updatedAt: NOW }), // null -> neutral 50
    };

    // enabled=false -> untouched
    expect(sortBySourceHealth(items, healthMap, { enabled: false, adFilterEnabled: false, now: NOW })).toBe(items);

    // enabled=true -> b(100) > c(50) > a(15)
    expect(
      sortBySourceHealth(items, healthMap, { enabled: true, adFilterEnabled: false, now: NOW }).map((i) => i.source)
    ).toEqual(["b", "c", "a"]);
  });

  it("keeps ad-filter-friendly sources above non-friendly sources regardless of health score", () => {
    const items = [
      { source: "otherFast", source_name: "其他極速" },
      { source: "lziSlow", source_name: "量子資源" },
      { source: "ffzyFast", source_name: "非凡影視" },
    ];
    const healthMap: SourceHealthMap = {
      otherFast: makeRecord({ source: "otherFast", success: 10, totalLatencyMs: 10000, latencySamples: 10, updatedAt: NOW }), // 100
      lziSlow: makeRecord({ source: "lziSlow", failure: 5, updatedAt: NOW }), // 15
      ffzyFast: makeRecord({ source: "ffzyFast", success: 10, totalLatencyMs: 10000, latencySamples: 10, updatedAt: NOW }), // 100
    };

    const sorted = sortBySourceHealth(items, healthMap, {
      enabled: true,
      adFilterEnabled: true,
      now: NOW,
    });
    expect(sorted.map((i) => i.source)).toEqual(["ffzyFast", "lziSlow", "otherFast"]);
  });

  it("prunes entries beyond MAX_SOURCE_HEALTH_ENTRIES by oldest updatedAt", () => {
    const map: SourceHealthMap = {};
    for (let i = 0; i < MAX_SOURCE_HEALTH_ENTRIES + 15; i++) {
      map[`src-${i}`] = makeRecord({ source: `src-${i}`, updatedAt: NOW + i });
    }
    const pruned = pruneHealthMap(map);
    expect(Object.keys(pruned)).toHaveLength(MAX_SOURCE_HEALTH_ENTRIES);
    expect(pruned["src-0"]).toBeUndefined();
    expect(pruned["src-14"]).toBeUndefined();
    expect(pruned["src-15"]).toBeDefined();
    expect(pruned[`src-${MAX_SOURCE_HEALTH_ENTRIES + 14}`]).toBeDefined();
  });
});

describe("sourceHealth persistence wrapper", () => {
  beforeEach(async () => {
    mockStorage.clear();
    _resetSourceHealthMemoryCache();
  });

  it("persists success/failure counts, latency, and resets cleanly across reload", async () => {
    await recordSourceSuccess("s1", "來源一", 2500, NOW);
    await recordSourceSuccess("s1", "來源一", 3500, NOW);
    await recordSourceSuccess("s1", "來源一", 3000, NOW);
    await recordSourceFailure("s1", "來源一", "ssl", NOW);
    await recordSourceFailure("s2", "來源二", "network", NOW);
    await recordSourceFailure("s2", "來源二", "other", NOW);
    await Promise.resolve();

    expect(mockStorage.has(SOURCE_HEALTH_STORAGE_KEY)).toBe(true);

    // Reload from scratch
    _resetSourceHealthMemoryCache();
    const reloaded = await loadSourceHealth();
    expect(reloaded.s1.success).toBe(3);
    expect(reloaded.s1.failure).toBe(1);
    expect(reloaded.s1.sslFailure).toBe(1);
    expect(reloaded.s1.latencySamples).toBe(3);
    expect(reloaded.s2.networkFailure).toBe(1);
    expect(reloaded.s2.otherFailure).toBe(1);

    const snapshot = buildHealthSnapshot(reloaded, NOW);
    expect(snapshot[0].source).toBe("s1");
    expect(snapshot[0].score).not.toBeNull();
    expect(snapshot[1].source).toBe("s2");
    expect(snapshot[1].score).toBeNull(); // only 2 samples

    await resetSourceHealth();
    expect(mockStorage.has(SOURCE_HEALTH_STORAGE_KEY)).toBe(false);
    const afterReset = await loadSourceHealth();
    expect(Object.keys(afterReset)).toHaveLength(0);
  });

  it("preserves concurrent records started while cachedMap is null", async () => {
    await Promise.all([
      recordSourceSuccess("s1", "來源一", 1200, NOW),
      recordSourceFailure("s2", "來源二", "network", NOW),
      recordSourceSuccess("s3", "來源三", 2000, NOW),
    ]);

    const loaded = await loadSourceHealth();
    expect(loaded.s1?.success).toBe(1);
    expect(loaded.s2?.failure).toBe(1);
    expect(loaded.s3?.success).toBe(1);
  });

  it("prevents stale in-flight load from overwriting resetSourceHealth via cacheEpoch", async () => {
    let resolveGetItem!: (val: string | null) => void;
    (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveGetItem = resolve;
        })
    );

    const loadTask = loadSourceHealth();
    await resetSourceHealth();
    resolveGetItem(JSON.stringify({ stale: makeRecord({ source: "stale", success: 9, updatedAt: NOW }) }));

    const resultFromStaleLoad = await loadTask;
    expect(resultFromStaleLoad.stale).toBeUndefined();
    const after = await loadSourceHealth();
    expect(after.stale).toBeUndefined();
  });

  it("guards updatedAt, lastSuccessAt, and lastFailureAt against system clock rollback", async () => {
    const later = NOW + 60_000;
    const earlier = NOW - 60_000;

    await recordSourceSuccess("s1", "來源一", 1000, later);
    await recordSourceFailure("s1", "來源一", "ssl", later);
    await recordSourceSuccess("s1", "來源一", 1500, earlier);
    await recordSourceFailure("s1", "來源一", "network", earlier);

    const loaded = await loadSourceHealth();
    expect(loaded.s1.updatedAt).toBe(later);
    expect(loaded.s1.lastSuccessAt).toBe(later);
    expect(loaded.s1.lastFailureAt).toBe(later);
  });

  it("prevents stale async recordSourceSuccess/Failure from resurrecting data after resetSourceHealth", async () => {
    let resolveGetItem!: (val: string | null) => void;
    (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveGetItem = resolve;
        })
    );

    const writeSuccess = recordSourceSuccess("ghost1", "幽靈源1", 1000, NOW);
    const writeFailure = recordSourceFailure("ghost2", "幽靈源2", "network", NOW);

    await resetSourceHealth();
    resolveGetItem(
      JSON.stringify({ old: makeRecord({ source: "old", success: 5, updatedAt: NOW }) })
    );
    await Promise.all([writeSuccess, writeFailure]);

    const after = await loadSourceHealth(NOW);
    expect(Object.keys(after)).toHaveLength(0);
    expect(mockStorage.has(SOURCE_HEALTH_STORAGE_KEY)).toBe(false);
  });

  it("clamps far-future timestamps to now + MAX_FUTURE_TIMESTAMP_DRIFT_MS on load, decay, and record", async () => {
    const farFuture = NOW + 365 * DAY_MS;
    const maxAllowed = NOW + MAX_FUTURE_TIMESTAMP_DRIFT_MS;

    expect(clampFutureTimestamp(farFuture, NOW)).toBe(maxAllowed);
    expect(clampFutureTimestamp(NOW + 60_000, NOW)).toBe(NOW + 60_000);

    // applyDecay clamps future updatedAt/lastSuccessAt/lastFailureAt
    const futureRec = makeRecord({
      source: "future",
      success: 5,
      updatedAt: farFuture,
      lastSuccessAt: farFuture,
      lastFailureAt: farFuture,
    });
    const decayed = applyDecay(futureRec, NOW);
    expect(decayed.updatedAt).toBe(maxAllowed);
    expect(decayed.lastSuccessAt).toBe(maxAllowed);
    expect(decayed.lastFailureAt).toBe(maxAllowed);

    // Loading persisted future record clamps timestamps
    mockStorage.set(
      SOURCE_HEALTH_STORAGE_KEY,
      JSON.stringify({ future: futureRec })
    );
    _resetSourceHealthMemoryCache();
    const loaded = await loadSourceHealth(NOW);
    expect(loaded.future.updatedAt).toBe(maxAllowed);
    expect(loaded.future.lastSuccessAt).toBe(maxAllowed);
    expect(loaded.future.lastFailureAt).toBe(maxAllowed);

    // Recording new event against a future record also clamps timestamps
    await recordSourceSuccess("future", "未來源", 2000, NOW);
    const afterRecord = await loadSourceHealth(NOW);
    expect(afterRecord.future.updatedAt).toBeLessThanOrEqual(maxAllowed);
    expect(afterRecord.future.lastSuccessAt).toBeLessThanOrEqual(maxAllowed);
  });
});
