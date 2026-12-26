jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

import {
  API,
  ApiTimeoutError,
  DEFAULT_API_TIMEOUT_MS,
  isApiTimeoutError,
} from "../api";

describe("API._fetch timeout and AbortSignal merging", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
  });

  const settle = <T>(promise: Promise<T>) =>
    promise.then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error })
    );

  const makeAbortAwareFetch = () =>
    jest.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
          return;
        }
        signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as any;

  it("uses 15s default timeout and throws distinguishable ApiTimeoutError", async () => {
    expect(DEFAULT_API_TIMEOUT_MS).toBe(15_000);
    let capturedSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return makeAbortAwareFetch()(_url, init);
    }) as any;

    const client = new API("http://example.local");
    const settled = settle(client.getServerConfig());

    // Still pending just before 15s
    await jest.advanceTimersByTimeAsync(14_999);
    expect(capturedSignal?.aborted).toBe(false);

    // Triggers timeout at 15s
    await jest.advanceTimersByTimeAsync(1);
    expect(capturedSignal?.aborted).toBe(true);

    const outcome = await settled;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(ApiTimeoutError);
      expect(isApiTimeoutError(outcome.error)).toBe(true);
      expect(outcome.error.name).toBe("TimeoutError");
      expect(outcome.error.isTimeout).toBe(true);
      expect(outcome.error.timeoutMs).toBe(15_000);
    }
  });

  it("allows overriding timeout via constructor and setTimeoutMs", async () => {
    global.fetch = makeAbortAwareFetch();

    const client = new API("http://example.local", 2_000);
    const firstSettled = settle(client.getServerConfig());
    await jest.advanceTimersByTimeAsync(2_000);
    const firstOutcome = await firstSettled;
    expect(firstOutcome.ok).toBe(false);
    if (!firstOutcome.ok) {
      expect(firstOutcome.error).toMatchObject({
        name: "TimeoutError",
        isTimeout: true,
        timeoutMs: 2_000,
      });
    }

    client.setTimeoutMs(500);
    const secondSettled = settle(client.getServerConfig());
    await jest.advanceTimersByTimeAsync(500);
    const secondOutcome = await secondSettled;
    expect(secondOutcome.ok).toBe(false);
    if (!secondOutcome.ok) {
      expect(secondOutcome.error).toMatchObject({
        name: "TimeoutError",
        isTimeout: true,
        timeoutMs: 500,
      });
    }
  });

  it("propagates timeout even if fetch ignores AbortSignal", async () => {
    let capturedSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }) as any;

    const client = new API("http://example.local", 1_000);
    const settled = settle(client.getServerConfig());
    await jest.advanceTimersByTimeAsync(1_000);

    expect(capturedSignal?.aborted).toBe(true);
    const outcome = await settled;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(ApiTimeoutError);
    }
  });

  it("respects caller AbortSignal without letting timeout swallow caller abort", async () => {
    let capturedSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return makeAbortAwareFetch()(_url, init);
    }) as any;

    const client = new API("http://example.local", 10_000);
    const callerController = new AbortController();
    const settled = settle(client.searchVideos("test", callerController.signal));

    await jest.advanceTimersByTimeAsync(500);
    expect(capturedSignal?.aborted).toBe(false);

    callerController.abort();
    expect(capturedSignal?.aborted).toBe(true);

    const outcome = await settled;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isApiTimeoutError(outcome.error)).toBe(false);
      expect(outcome.error.name).toBe("AbortError");
    }
  });

  it("rejects immediately when caller AbortSignal is already aborted", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    const client = new API("http://example.local");
    const callerController = new AbortController();
    callerController.abort();

    const outcome = await settle(client.searchVideos("already-aborted", callerController.signal));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isApiTimeoutError(outcome.error)).toBe(false);
      expect(outcome.error.name).toBe("AbortError");
    }
  });

  it("still times out when caller supplies a signal that never aborts", async () => {
    let capturedSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return makeAbortAwareFetch()(_url, init);
    }) as any;

    const client = new API("http://example.local", 3_000);
    const callerController = new AbortController();
    const settled = settle(client.searchVideos("slow-search", callerController.signal));

    await jest.advanceTimersByTimeAsync(3_000);
    expect(capturedSignal?.aborted).toBe(true);
    expect(callerController.signal.aborted).toBe(false);
    const outcome = await settled;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(ApiTimeoutError);
    }
  });

  it("applies timeout to 401 retry after session restoration", async () => {
    let callCount = 0;
    let secondSignal: AbortSignal | undefined;
    let notifySecondFetch!: () => void;
    const secondFetchStarted = new Promise<void>((resolve) => {
      notifySecondFetch = resolve;
    });

    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve({
          ok: false,
          status: 401,
          json: async () => ({}),
        } as Response);
      }
      secondSignal = init?.signal ?? undefined;
      notifySecondFetch();
      return makeAbortAwareFetch()(_url, init);
    }) as any;

    const client = new API("http://example.local", 2_000);
    const restorer = jest.fn(async () => true);
    client.setSessionRestorer(restorer);

    const settled = settle(client.getServerConfig());
    await secondFetchStarted;

    expect(restorer).toHaveBeenCalledTimes(1);
    expect(callCount).toBe(2);
    expect(secondSignal?.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(2_000);
    expect(secondSignal?.aborted).toBe(true);
    const outcome = await settled;
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(ApiTimeoutError);
    }
  });

  it("returns normal responses unaffected and clears pending timer", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ SiteName: "JOJO", StorageType: "localstorage" }),
    })) as any;

    const client = new API("http://example.local", 15_000);
    const config = await client.getServerConfig();

    expect(config).toEqual({ SiteName: "JOJO", StorageType: "localstorage" });
    expect(jest.getTimerCount()).toBe(0);
  });
});
