import React from "react";
import TestRenderer, { act } from "react-test-renderer";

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

import {
  APP_ERROR_LOG_STORAGE_KEY,
  AppErrorLogManager,
  MAX_ERROR_LOG_ENTRIES,
  sanitizeErrorMessage,
} from "../errorLog";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";

describe("errorLog and AppErrorBoundary", () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it("redacts full URLs and sensitive query params from error messages", () => {
    const raw =
      "Fetch failed for https://cdn.example.com:8443/live/stream.m3u8?token=SECRET123&sig=ABCDEF";
    const sanitized = sanitizeErrorMessage(raw);
    expect(sanitized).toContain("[host:cdn.example.com:8443]");
    expect(sanitized).not.toContain("SECRET123");
    expect(sanitized).not.toContain("/live/stream.m3u8");
    expect(sanitized).not.toContain("ABCDEF");
    expect(sanitizeErrorMessage("auth=my_secret_value")).toContain("auth=[redacted]");
  });

  it("persists latest entries capped at MAX_ERROR_LOG_ENTRIES and clears cleanly", async () => {
    expect(await AppErrorLogManager.getAll()).toEqual([]);
    expect(await AppErrorLogManager.getLatest()).toBeNull();

    for (let i = 0; i < MAX_ERROR_LOG_ENTRIES + 4; i++) {
      await AppErrorLogManager.record({
        type: "js",
        message: `err-${i}`,
        page: "home",
        timestamp: 1000 + i,
      });
    }

    const all = await AppErrorLogManager.getAll();
    expect(all).toHaveLength(MAX_ERROR_LOG_ENTRIES);
    expect(all[0].message).toBe(`err-${MAX_ERROR_LOG_ENTRIES + 3}`);
    expect((await AppErrorLogManager.getLatest())?.message).toBe(
      `err-${MAX_ERROR_LOG_ENTRIES + 3}`
    );

    const raw = mockStorage.get(APP_ERROR_LOG_STORAGE_KEY) || "";
    expect(raw.length).toBeGreaterThan(0);

    await AppErrorLogManager.clear();
    expect(await AppErrorLogManager.getAll()).toEqual([]);
  });

  it("AppErrorBoundary catches render errors, displays fallback UI, and records diagnostic entry", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const onGoHome = jest.fn();

    const Boom = () => {
      throw new Error("boom at https://secret.example.com/v.m3u8?token=XYZ");
    };

    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        React.createElement(AppErrorBoundary, {
          scope: "play",
          onGoHome,
          children: React.createElement(Boom),
        })
      );
    });

    const jsonText = JSON.stringify(tree.toJSON());
    expect(jsonText).toContain("畫面發生異常");
    expect(jsonText).toContain("重試");
    expect(jsonText).toContain("返回首頁");

    const latest = await AppErrorLogManager.getLatest();
    expect(latest).toBeTruthy();
    expect(latest?.page).toBe("play");
    expect(latest?.type).toBe("js");
    expect(latest?.message).not.toContain("XYZ");
    expect(latest?.message).toContain("[host:secret.example.com]");

    spy.mockRestore();
  });
});
