type MockServer = {
  listen: jest.Mock;
  on: jest.Mock;
  close: jest.Mock;
  emitError: (err: Error) => void;
  triggerListen: () => void;
};

const createdServers: MockServer[] = [];

jest.mock("react-native-tcp-socket", () => ({
  __esModule: true,
  default: {
    createServer: jest.fn(() => {
      const listeners: Record<string, ((...args: any[]) => void)[]> = {};
      let listenCb: (() => void) | null = null;
      const server: MockServer = {
        listen: jest.fn((_opts: any, cb: () => void) => {
          listenCb = cb;
        }),
        on: jest.fn((event: string, cb: (...args: any[]) => void) => {
          listeners[event] = listeners[event] || [];
          listeners[event].push(cb);
        }),
        close: jest.fn(),
        emitError: (err: Error) => {
          (listeners.error || []).forEach((fn) => fn(err));
        },
        triggerListen: () => {
          listenCb?.();
        },
      };
      createdServers.push(server);
      return server;
    }),
  },
}));

jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    fetch: jest.fn(async () => ({ type: "wifi", details: { ipAddress: "192.168.1.10" } })),
  },
}));

import TCPHttpServer, { LOCAL_HTTP_PORT } from "../tcpHttpServer";

describe("TCPHttpServer robustness", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    createdServers.length = 0;
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("rejects and cleans up state when listen callback never fires", async () => {
    const server = new TCPHttpServer({ listenTimeoutMs: 3000 });
    const promise = server.startLocal("adfilter");

    expect(createdServers).toHaveLength(1);
    jest.advanceTimersByTime(3000);

    await expect(promise).rejects.toThrow(/listen timeout/i);
    expect(server.getIsRunning()).toBe(false);
    expect(createdServers[0].close).toHaveBeenCalledTimes(1);

    // Retry should succeed cleanly with a fresh server instance
    const retryPromise = server.startLocal("adfilter");
    expect(createdServers).toHaveLength(2);
    createdServers[1].triggerListen();
    await expect(retryPromise).resolves.toBe(`http://127.0.0.1:${LOCAL_HTTP_PORT}`);
    expect(server.getIsRunning()).toBe(true);
  });

  it("cleans up server instance when error fires after listen so retry works", async () => {
    const server = new TCPHttpServer({ listenTimeoutMs: 3000 });
    const startPromise = server.startLocal("adfilter");
    createdServers[0].triggerListen();
    await startPromise;
    expect(server.getIsRunning()).toBe(true);

    // Simulate runtime error after listen succeeded
    createdServers[0].emitError(new Error("EADDRINUSE or socket reset"));
    expect(server.getIsRunning()).toBe(false);
    expect(createdServers[0].close).toHaveBeenCalledTimes(1);

    // Next startLocal must create a fresh server and succeed
    const retryPromise = server.startLocal("adfilter");
    expect(createdServers).toHaveLength(2);
    createdServers[1].triggerListen();
    await expect(retryPromise).resolves.toBe(`http://127.0.0.1:${LOCAL_HTTP_PORT}`);
    expect(server.getIsRunning()).toBe(true);
  });

  it("clears pending startingPromise and server when stop() is called mid-listen", async () => {
    const server = new TCPHttpServer({ listenTimeoutMs: 3000 });
    const pending = server.startLocal("adfilter");

    expect(createdServers).toHaveLength(1);
    server.stop();

    await expect(pending).rejects.toThrow(/stopped/i);
    expect(server.getIsRunning()).toBe(false);
    expect(createdServers[0].close).toHaveBeenCalledTimes(1);

    // Late listen callback must not revive state
    createdServers[0].triggerListen();
    expect(server.getIsRunning()).toBe(false);
  });

  it("keeps server running when another owner is still active", async () => {
    const server = new TCPHttpServer({ listenTimeoutMs: 3000 });
    const p1 = server.start("remote");
    // start() awaits NetInfo.fetch() before calling ensureListening()
    await Promise.resolve();
    await Promise.resolve();
    createdServers[0].triggerListen();
    await expect(p1).resolves.toBe(`http://192.168.1.10:${LOCAL_HTTP_PORT}`);

    await expect(server.startLocal("adfilter")).resolves.toBe(
      `http://127.0.0.1:${LOCAL_HTTP_PORT}`
    );

    server.stop("adfilter");
    expect(server.getIsRunning()).toBe(true);
    expect(createdServers[0].close).not.toHaveBeenCalled();

    server.stop("remote");
    expect(server.getIsRunning()).toBe(false);
    expect(createdServers[0].close).toHaveBeenCalledTimes(1);
  });
});
