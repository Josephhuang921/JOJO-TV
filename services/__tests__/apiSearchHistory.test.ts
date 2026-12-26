jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

import { API } from "../api";

describe("API.deleteSearchHistory A4", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    })) as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("encodes non-ASCII and special characters in keyword query parameter", async () => {
    const client = new API("http://example.local");
    await client.deleteSearchHistory("星際 效應&test=1");

    expect(global.fetch).toHaveBeenCalledWith(
      `http://example.local/api/searchhistory?keyword=${encodeURIComponent("星際 效應&test=1")}`,
      expect.objectContaining({ method: "DELETE", signal: expect.any(AbortSignal) })
    );
  });

  it("omits keyword query parameter when clearing all search history", async () => {
    const client = new API("http://example.local");
    await client.deleteSearchHistory();

    expect(global.fetch).toHaveBeenCalledWith(
      "http://example.local/api/searchhistory",
      expect.objectContaining({ method: "DELETE", signal: expect.any(AbortSignal) })
    );
  });
});
