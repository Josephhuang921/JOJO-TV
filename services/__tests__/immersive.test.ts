import { NativeModules, Platform } from "react-native";
import {
  IMMERSIVE_MODULE_NAME,
  enterImmersive,
  exitImmersive,
  isImmersiveAvailable,
} from "../immersive";

describe("services/immersive", () => {
  const originalOS = Platform.OS;
  const originalMod = NativeModules[IMMERSIVE_MODULE_NAME];

  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOS, configurable: true });
    if (originalMod === undefined) {
      delete NativeModules[IMMERSIVE_MODULE_NAME];
    } else {
      NativeModules[IMMERSIVE_MODULE_NAME] = originalMod;
    }
  });

  it("is a safe no-op on iOS even when native module exists", () => {
    const enter = jest.fn();
    const exit = jest.fn();
    Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
    NativeModules[IMMERSIVE_MODULE_NAME] = { enterImmersive: enter, exitImmersive: exit };

    expect(isImmersiveAvailable()).toBe(false);
    expect(() => enterImmersive()).not.toThrow();
    expect(() => exitImmersive()).not.toThrow();
    expect(enter).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it("is a safe no-op on Android when native module is missing", () => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    delete NativeModules[IMMERSIVE_MODULE_NAME];

    expect(isImmersiveAvailable()).toBe(false);
    expect(() => enterImmersive()).not.toThrow();
    expect(() => exitImmersive()).not.toThrow();
  });

  it("forwards enterImmersive and exitImmersive on Android when module is present", () => {
    const enter = jest.fn();
    const exit = jest.fn();
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    NativeModules[IMMERSIVE_MODULE_NAME] = { enterImmersive: enter, exitImmersive: exit };

    expect(isImmersiveAvailable()).toBe(true);
    enterImmersive();
    exitImmersive();
    expect(enter).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("swallows native exceptions safely", () => {
    const enter = jest.fn(() => {
      throw new Error("boom");
    });
    const exit = jest.fn(() => {
      throw new Error("boom");
    });
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    NativeModules[IMMERSIVE_MODULE_NAME] = { enterImmersive: enter, exitImmersive: exit };

    expect(() => enterImmersive()).not.toThrow();
    expect(() => exitImmersive()).not.toThrow();
  });
});
