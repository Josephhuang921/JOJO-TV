import {
  ALL_SOURCES_FAILED_MESSAGE,
  PLAYBACK_ERROR_DETAIL_MAX_LENGTH,
  PLAYBACK_ERROR_RAW_MAX_LENGTH,
  classifyPlaybackError,
  extractRawErrorMessage,
  formatPlaybackDiagnosticMessage,
  getPlaybackErrorUserMessage,
  sanitizePlaybackErrorDetail,
} from "../playbackError";

describe("playbackError utility", () => {
  it("classifies all specified SSL exception patterns as ssl (including when IOException is also present)", () => {
    const sslSamples = [
      "javax.net.ssl.SSLHandshakeException: Chain validation failed",
      "java.security.cert.CertPathValidatorException: Trust anchor for certification path not found",
      "Trust anchor missing in system store",
      "SSLPeerUnverifiedException: Hostname not verified",
      "java.security.cert.CertificateException: expired",
      "javax.net.ssl.SSLException: Read error; java.io.IOException: Connection reset",
    ];

    for (const sample of sslSamples) {
      const result = classifyPlaybackError({ error: sample });
      expect(result.type).toBe("ssl");
      expect(result.rawMessage).toBe(sample);
    }
  });

  it("classifies all specified network exception patterns as network", () => {
    const networkSamples = [
      "java.net.UnknownHostException: Unable to resolve host p.bvvvvvv7f.com",
      "HttpDataSourceException: Response code 502",
      "java.net.SocketTimeoutException: timeout",
      "java.net.ConnectException: Failed to connect",
      "java.io.IOException: unexpected end of stream",
      "net::ERR_NAME_NOT_RESOLVED",
      "net::ERR_CONNECTION_REFUSED",
      "net::ERR_TIMED_OUT",
    ];

    for (const sample of networkSamples) {
      const result = classifyPlaybackError(sample);
      expect(result.type).toBe("network");
    }
  });

  it("classifies unrecognized errors as other and truncates rawMessage to 300 chars", () => {
    const longMsg = "UnrecognizedDecoderError: " + "x".repeat(400);
    const result = classifyPlaybackError(new Error(longMsg));
    expect(result.type).toBe("other");
    expect(result.rawMessage.length).toBe(PLAYBACK_ERROR_RAW_MAX_LENGTH);
    expect(result.rawMessage.startsWith("Error: UnrecognizedDecoderError:")).toBe(true);
  });

  it("extractRawErrorMessage handles nested payloads safely", () => {
    expect(extractRawErrorMessage({ error: { message: "Nested SSLHandshakeException" } })).toBe(
      "Nested SSLHandshakeException"
    );
    expect(extractRawErrorMessage(null)).toBe("");
    expect(extractRawErrorMessage({ code: 404 })).toBe('{"code":404}');
  });

  it("sanitizes detail by stripping URL queries/tokens, preserving host, and truncating to 200 chars", () => {
    const raw =
      "UnknownHostException https://user:pw@vip.ffzy-online2.com:443/2026/seg.ts?token=SECRET_TOK&sig=XYZ " +
      "a".repeat(260);
    const sanitized = sanitizePlaybackErrorDetail(raw);
    expect(sanitized).toBeDefined();
    expect(sanitized!.length).toBe(PLAYBACK_ERROR_DETAIL_MAX_LENGTH);
    expect(sanitized).toContain("[host:vip.ffzy-online2.com:443]");
    expect(sanitized).not.toContain("SECRET_TOK");
    expect(sanitized).not.toContain("XYZ");
    expect(sanitized).not.toContain("/2026/seg.ts");
    expect(sanitized).not.toContain("user:pw");

    expect(sanitizePlaybackErrorDetail("   ")).toBeUndefined();
    expect(sanitizePlaybackErrorDetail(undefined)).toBeUndefined();
  });

  it("formats diagnostic message with errorType and sanitized raw summary", () => {
    const msg = formatPlaybackDiagnosticMessage(
      "network",
      "UnknownHostException: https://p.bvvvvvv7f.com/index.m3u8?token=ABC123"
    );
    expect(msg).toContain("network 播放錯誤：");
    expect(msg).toContain("UnknownHostException");
    expect(msg).toContain("[host:p.bvvvvvv7f.com]");
    expect(msg).not.toContain("ABC123");
    expect(msg).not.toContain("/index.m3u8");

    expect(formatPlaybackDiagnosticMessage("ssl", "")).toBe("ssl 播放錯誤");
  });

  it("provides human-readable user messages", () => {
    expect(getPlaybackErrorUserMessage("ssl")).toBe("此來源憑證異常，正在自動換源");
    expect(getPlaybackErrorUserMessage("network")).toBe("此來源連線失敗，正在自動換源");
    expect(getPlaybackErrorUserMessage("other")).toBe("此來源播放失敗，正在自動換源");
    expect(ALL_SOURCES_FAILED_MESSAGE).toBe("所有來源都無法播放，請手動選源或返回");
  });
});
