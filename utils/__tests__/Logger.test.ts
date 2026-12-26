import { LogLevel, Logger } from "../Logger";

describe("Logger release vs dev output levels", () => {
  const originalDev = (global as any).__DEV__;
  let logSpy: jest.SpyInstance;
  let infoSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    infoSpy = jest.spyOn(console, "info").mockImplementation(() => {});
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    (global as any).__DEV__ = true;
    Logger.setMinLevel(LogLevel.DEBUG);
  });

  afterEach(() => {
    (global as any).__DEV__ = originalDev;
    logSpy.mockRestore();
    infoSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("outputs all levels in dev mode (__DEV__ = true)", () => {
    (global as any).__DEV__ = true;
    Logger.debug("d-msg");
    Logger.info("i-msg");
    Logger.warn("w-msg");
    Logger.error("e-msg");

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("respects setMinLevel in dev mode", () => {
    (global as any).__DEV__ = true;
    Logger.setMinLevel(LogLevel.WARN);
    Logger.debug("d-msg");
    Logger.info("i-msg");
    Logger.warn("w-msg");
    Logger.error("e-msg");

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("silences debug/info and outputs warn/error in release mode (__DEV__ = false)", () => {
    (global as any).__DEV__ = false;
    Logger.debug("d-msg");
    Logger.info("i-msg");
    Logger.warn("w-msg");
    Logger.error("e-msg");

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("[WARN]");
    expect(errorSpy.mock.calls[0][0]).toContain("[ERROR]");
  });

  it("applies release level rule to tagged loggers and ignores setMinLevel(DEBUG) in release", () => {
    (global as any).__DEV__ = false;
    Logger.setMinLevel(LogLevel.DEBUG);
    const tagged = Logger.withTag("PlayerStore");

    tagged.debug("d-msg");
    tagged.info("i-msg");
    tagged.warn("w-msg");
    tagged.error("e-msg");

    expect(logSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain("[WARN][PlayerStore]");
    expect(errorSpy.mock.calls[0][0]).toContain("[ERROR][PlayerStore]");
  });
});
