jest.mock("react-native", () => ({
  Platform: { OS: "android" },
  NativeModules: {
    AudioVolume: {
      getTrustDiagnostics: jest.fn(),
      selfCheckFfzyTlsNative: jest.fn(),
    },
  },
}));

import { NativeModules, Platform } from "react-native";
import {
  formatNativeTrustCallSummary,
  getTrustDiagnostics,
  runTrustDiagnosticsSuite,
  selfCheckFfzyTlsNative,
} from "../trustDiagnostics";

describe("trustDiagnostics v22", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as any).OS = "android";
  });

  it("reads diagnostics AFTER both JS and native self-checks complete", async () => {
    const order: string[] = [];
    let resolveJs!: (v: string) => void;
    let resolveNative!: (v: string) => void;

    const jsPromise = new Promise<string>((resolve) => {
      resolveJs = resolve;
    });
    const nativePromise = new Promise<string>((resolve) => {
      resolveNative = resolve;
    });

    const fetchDiagnostics = jest.fn(async () => {
      order.push("diag");
      return "enabled=true;calls=2;lastHost=vip.ffzy-online2.com";
    });

    const suitePromise = runTrustDiagnosticsSuite({
      runJsSelfCheck: async () => {
        order.push("js-start");
        const val = await jsPromise;
        order.push("js-end");
        return val;
      },
      runNativeSelfCheck: async () => {
        order.push("native-start");
        const val = await nativePromise;
        order.push("native-end");
        return val;
      },
      fetchDiagnostics,
    });

    // Neither check finished yet -> diagnostics MUST NOT have been read
    await Promise.resolve();
    expect(fetchDiagnostics).not.toHaveBeenCalled();

    resolveJs("TLS 失敗 (TypeError: Network request failed)");
    await Promise.resolve();
    await Promise.resolve();
    // Native still running -> diagnostics MUST still wait
    expect(fetchDiagnostics).not.toHaveBeenCalled();

    resolveNative("TLS OK (HTTP 502)");
    const result = await suitePromise;

    expect(fetchDiagnostics).toHaveBeenCalledTimes(1);
    expect(order.indexOf("js-end")).toBeLessThan(order.indexOf("diag"));
    expect(order.indexOf("native-end")).toBeLessThan(order.indexOf("diag"));
    expect(result).toEqual({
      jsSelfCheck: "TLS 失敗 (TypeError: Network request failed)",
      nativeSelfCheck: "TLS OK (HTTP 502)",
      diagnostics: "enabled=true;calls=2;lastHost=vip.ffzy-online2.com",
    });
  });

  it("still reads diagnostics when a self-check rejects unexpectedly", async () => {
    const result = await runTrustDiagnosticsSuite({
      runJsSelfCheck: async () => {
        throw new Error("boom");
      },
      runNativeSelfCheck: async () => "TLS OK (HTTP 502)",
      fetchDiagnostics: async () => "enabled=true;calls=1",
    });

    expect(result.jsSelfCheck).toContain("TLS 失敗");
    expect(result.jsSelfCheck).toContain("boom");
    expect(result.nativeSelfCheck).toBe("TLS OK (HTTP 502)");
    expect(result.diagnostics).toBe("enabled=true;calls=1");
  });

  it("selfCheckFfzyTlsNative delegates to native bridge and handles missing/non-android", async () => {
    const mod = (NativeModules as any).AudioVolume;
    mod.selfCheckFfzyTlsNative.mockResolvedValueOnce("TLS OK (HTTP 502)");
    expect(await selfCheckFfzyTlsNative()).toBe("TLS OK (HTTP 502)");

    const orig = mod.selfCheckFfzyTlsNative;
    mod.selfCheckFfzyTlsNative = undefined;
    expect(await selfCheckFfzyTlsNative()).toContain("bridge=missing");
    mod.selfCheckFfzyTlsNative = orig;

    (Platform as any).OS = "ios";
    expect(await selfCheckFfzyTlsNative()).toContain("non-android");
    expect(await getTrustDiagnostics()).toContain("non-android");
  });

  it("formats native engine TrustManager call counts accurately", () => {
    expect(
      formatNativeTrustCallSummary(
        "enabled=true;calls=7(2a=0,s=1,e=0,x=6);nativeTls=4(ok=3,fail=1,init=1);lastHost=vip.ffzy-online2.com"
      )
    ).toBe("原生引擎 TrustManager 呼叫計數：總計 7 次｜原生 TLS 4（成功 3／失敗 1／init 1）");

    expect(formatNativeTrustCallSummary("enabled=true;calls=2(2a=0,s=1,e=0,x=1)")).toBe(
      "原生引擎 TrustManager 呼叫計數：總計 2 次（原生 TLS 未回報）"
    );

    expect(formatNativeTrustCallSummary("enabled=false;bridge=missing")).toBe(
      "原生引擎 TrustManager 呼叫計數：尚無資料"
    );
  });
});
