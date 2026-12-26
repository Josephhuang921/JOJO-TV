import { NativeModules, Platform } from "react-native";

interface NativeTrustModule {
  getTrustDiagnostics?: () => Promise<string>;
  selfCheckFfzyTlsNative?: () => Promise<string>;
}

export interface TrustDiagnosticsSuiteResult {
  jsSelfCheck: string;
  nativeSelfCheck: string;
  diagnostics: string;
}

export interface TrustDiagnosticsSuiteDeps {
  runJsSelfCheck?: () => Promise<string>;
  runNativeSelfCheck?: () => Promise<string>;
  fetchDiagnostics?: () => Promise<string>;
}

export async function getTrustDiagnostics(): Promise<string> {
  if (Platform.OS !== "android") return "enabled=false;platform=non-android";
  const mod = (NativeModules as { AudioVolume?: NativeTrustModule } | undefined)?.AudioVolume;
  if (!mod?.getTrustDiagnostics) return "enabled=unknown;bridge=missing";
  try {
    return await mod.getTrustDiagnostics();
  } catch {
    return "enabled=unknown;bridge=error";
  }
}

/** Native TLS self-check via HttpsURLConnection + CompositeTrustManager. */
export async function selfCheckFfzyTlsNative(): Promise<string> {
  if (Platform.OS !== "android") return "略過 (non-android)";
  const mod = (NativeModules as { AudioVolume?: NativeTrustModule } | undefined)?.AudioVolume;
  if (!mod?.selfCheckFfzyTlsNative) return "原生自檢不可用 (bridge=missing)";
  try {
    return await mod.selfCheckFfzyTlsNative();
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return `TLS 失敗 (${msg.slice(0, 160)})`;
  }
}

/** Any HTTP status means TLS succeeded; only transport errors fail. */
export async function selfCheckFfzyTls(): Promise<string> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
  try {
    const res = await fetch("https://vip.ffzy-online2.com/", {
      method: "GET",
      signal: controller?.signal,
    });
    return `TLS OK (HTTP ${res.status})`;
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return `TLS 失敗 (${msg.slice(0, 120)})`;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Format a concise line summarizing CompositeTrustManager and native Media3 OkHttp TLS counters.
 */
export function formatNativeTrustCallSummary(diagnostics: string): string {
  const callsMatch = diagnostics.match(/(?:^|;)calls=(\d+)/);
  const nativeMatch = diagnostics.match(
    /(?:^|;)nativeTls=(\d+)\(ok=(\d+),fail=(\d+),init=(\d+)\)/
  );
  if (!callsMatch && !nativeMatch) {
    return "原生引擎 TrustManager 呼叫計數：尚無資料";
  }
  const totalCalls = callsMatch ? callsMatch[1] : "?";
  if (!nativeMatch) {
    return `原生引擎 TrustManager 呼叫計數：總計 ${totalCalls} 次（原生 TLS 未回報）`;
  }
  const [, tlsStart, tlsOk, tlsFail, okHttpInit] = nativeMatch;
  return `原生引擎 TrustManager 呼叫計數：總計 ${totalCalls} 次｜原生 TLS ${tlsStart}（成功 ${tlsOk}／失敗 ${tlsFail}／init ${okHttpInit}）`;
}

/**
 * Run JS fetch and native TLS self-checks first, then read CompositeTrustManager
 * diagnostics so counters and lastFailure reflect both completed checks.
 */
export async function runTrustDiagnosticsSuite(
  deps: TrustDiagnosticsSuiteDeps = {}
): Promise<TrustDiagnosticsSuiteResult> {
  const runJs = deps.runJsSelfCheck ?? selfCheckFfzyTls;
  const runNative = deps.runNativeSelfCheck ?? selfCheckFfzyTlsNative;
  const fetchDiag = deps.fetchDiagnostics ?? getTrustDiagnostics;

  const safeRun = async (fn: () => Promise<string>): Promise<string> => {
    try {
      return await fn();
    } catch (e) {
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      return `TLS 失敗 (${msg.slice(0, 160)})`;
    }
  };

  const [jsSelfCheck, nativeSelfCheck] = await Promise.all([safeRun(runJs), safeRun(runNative)]);
  const diagnostics = await safeRun(fetchDiag);
  return { jsSelfCheck, nativeSelfCheck, diagnostics };
}
