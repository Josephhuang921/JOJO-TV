import { NativeModules, Platform } from "react-native";

interface NativeTrustModule {
  getTrustDiagnostics?: () => Promise<string>;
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
