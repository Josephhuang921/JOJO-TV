import {
  ALL_SOURCES_FAILED_MESSAGE,
  MAX_ERROR_CAUSE_DEPTH,
  PLAYBACK_ERROR_DETAIL_MAX_LENGTH,
  PLAYBACK_ERROR_RAW_MAX_LENGTH,
  classifyPlaybackError,
  extractFullErrorMessage,
  extractRawErrorMessage,
  formatPlaybackDiagnosticMessage,
  getPlaybackErrorUserMessage,
  sanitizePlaybackErrorDetail,
} from "../playbackError";

describe("playbackError utility", () => {
  it("classifies all specified SSL exception patterns as ssl (including when IOException is also present)", () => {
    const sslSamples = [
      "SSL_TRUST_ANCHOR: Error thrown by TLS handshake",
      "SSL_TRUST_ANCHOR",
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

  describe("v18 hardening: full-message classification, cause cycle/depth guard, HTTP subtypes, expanded redaction", () => {
    it("classifies using un-truncated full message even when keyword appears past 300 chars, while truncating rawMessage", () => {
      const prefix = "ExoPlaybackException: " + "a".repeat(350) + " Caused by: ";
      const sslLong = prefix + "javax.net.ssl.SSLHandshakeException: Handshake failed";
      const resSsl = classifyPlaybackError(sslLong);
      expect(resSsl.type).toBe("ssl");
      expect(resSsl.subType).toBe("ssl");
      expect(resSsl.rawMessage.length).toBe(PLAYBACK_ERROR_RAW_MAX_LENGTH);

      const httpLong = prefix + "HttpDataSourceException: Response code: 403 Forbidden";
      const resHttp = classifyPlaybackError(httpLong);
      expect(resHttp.type).toBe("network");
      expect(resHttp.subType).toBe("http_403");
      expect(resHttp.httpStatus).toBe(403);
      expect(resHttp.rawMessage.length).toBe(PLAYBACK_ERROR_RAW_MAX_LENGTH);
    });

    it("walks nested cause chains safely with seen-set cycle guard and depth limit", () => {
      // Circular cause reference (self-loop & mutual loop)
      const selfLoop: any = { message: "Outer failure" };
      selfLoop.cause = selfLoop;
      expect(extractFullErrorMessage(selfLoop)).toBe("Outer failure");

      const a: any = { message: "Node A" };
      const b: any = { message: "Node B: UnknownHostException", cause: a };
      a.cause = b;
      const resCycle = classifyPlaybackError(a);
      expect(resCycle.type).toBe("network");
      expect(resCycle.subType).toBe("network");

      // Deep cause chain beyond MAX_ERROR_CAUSE_DEPTH stops cleanly without throwing
      let deep: any = { message: "Leaf SSLHandshakeException" };
      for (let i = 0; i < MAX_ERROR_CAUSE_DEPTH + 5; i++) {
        deep = { message: `Layer ${i}`, cause: deep };
      }
      const deepText = extractFullErrorMessage(deep);
      expect(deepText).toContain(`Layer ${MAX_ERROR_CAUSE_DEPTH + 4}`);
      expect(deepText).not.toContain("Leaf SSLHandshakeException");
    });

    it("sub-classifies HTTP 401/403/404/429/4xx/5xx from text and structured error fields", () => {
      expect(classifyPlaybackError("HttpDataSourceException: Response code: 401")).toMatchObject({
        type: "network",
        subType: "http_401",
        httpStatus: 401,
      });
      expect(classifyPlaybackError({ statusCode: 403, message: "Forbidden" })).toMatchObject({
        type: "network",
        subType: "http_403",
        httpStatus: 403,
      });
      expect(classifyPlaybackError("HTTP/1.1 404 Not Found")).toMatchObject({
        type: "network",
        subType: "http_404",
        httpStatus: 404,
      });
      expect(classifyPlaybackError({ cause: { responseCode: 429, message: "Rate limited" } })).toMatchObject({
        type: "network",
        subType: "http_429",
        httpStatus: 429,
      });
      expect(classifyPlaybackError("HTTP status: 410 Gone")).toMatchObject({
        type: "network",
        subType: "http_4xx",
        httpStatus: 410,
      });
      expect(classifyPlaybackError("HttpDataSourceException: Response code 502")).toMatchObject({
        type: "network",
        subType: "http_5xx",
        httpStatus: 502,
      });

      expect(getPlaybackErrorUserMessage("network", "http_401")).toContain("權限");
      expect(getPlaybackErrorUserMessage("network", "http_403")).toContain("權限");
      expect(getPlaybackErrorUserMessage("network", "http_404")).toContain("404");
      expect(getPlaybackErrorUserMessage("network", "http_429")).toContain("頻繁");
      expect(getPlaybackErrorUserMessage("network", "http_5xx")).toContain("伺服器");
    });

    it("redacts expanded signing parameters (case-insensitive) and auth headers in diagnostic detail", () => {
      const raw =
        "Failed query ?id=123&Sign=ABC999&SIGNATURE=ZZZ&Token=TOK1&Auth=AUTH2&KEY=K3&Expires=1799999&Policy=POL4&X-Amz-Signature=AMZ5&hdnts=HDN6 Authorization: Bearer SECRET_JWT";
      const sanitized = sanitizePlaybackErrorDetail(raw, 400);
      expect(sanitized).toBeDefined();
      expect(sanitized).toContain("id=123");
      expect(sanitized).toContain("Sign=[redacted]");
      expect(sanitized).toContain("SIGNATURE=[redacted]");
      expect(sanitized).toContain("Token=[redacted]");
      expect(sanitized).toContain("Auth=[redacted]");
      expect(sanitized).toContain("KEY=[redacted]");
      expect(sanitized).toContain("Expires=[redacted]");
      expect(sanitized).toContain("Policy=[redacted]");
      expect(sanitized).toContain("X-Amz-Signature=[redacted]");
      expect(sanitized).toContain("hdnts=[redacted]");
      expect(sanitized).toContain("Authorization: [redacted]");

      for (const secret of ["ABC999", "ZZZ", "TOK1", "AUTH2", "K3", "1799999", "POL4", "AMZ5", "HDN6", "SECRET_JWT"]) {
        expect(sanitized).not.toContain(secret);
      }
    });
  });
});
