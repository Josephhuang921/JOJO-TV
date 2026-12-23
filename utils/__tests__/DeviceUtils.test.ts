import { Dimensions, Platform } from "react-native";
import { DeviceUtils, resolveDeviceType } from "../DeviceUtils";

jest.mock("react-native", () => ({
  Dimensions: {
    get: jest.fn(),
  },
  Platform: {
    isTV: false,
  },
}));

const mockedDimensions = Dimensions as jest.Mocked<typeof Dimensions>;
const mutablePlatform = Platform as { isTV: boolean };

describe("resolveDeviceType", () => {
  it("手機直向 (412x915, isTV=false) -> mobile", () => {
    expect(resolveDeviceType({ width: 412, height: 915, isTV: false })).toBe("mobile");
  });

  it("手機橫向 (915x412, isTV=false) -> mobile（寬>768 但短邊小）", () => {
    expect(resolveDeviceType({ width: 915, height: 412, isTV: false })).toBe("mobile");
  });

  it("平板直向 (800x1280, isTV=false) -> tablet", () => {
    expect(resolveDeviceType({ width: 800, height: 1280, isTV: false })).toBe("tablet");
  });

  it("平板橫向 (1280x800, isTV=false) -> tablet（非 TV 永不因寬度變 tv）", () => {
    expect(resolveDeviceType({ width: 1280, height: 800, isTV: false })).toBe("tablet");
  });

  it("TV (1920x1080, isTV=true) -> tv", () => {
    expect(resolveDeviceType({ width: 1920, height: 1080, isTV: true })).toBe("tv");
  });

  it("TV 小尺寸 (412x915, isTV=true) -> tv", () => {
    expect(resolveDeviceType({ width: 412, height: 915, isTV: true })).toBe("tv");
  });

  it("短邊 600 門檻邊界", () => {
    expect(resolveDeviceType({ width: 600, height: 960, isTV: false })).toBe("tablet");
    expect(resolveDeviceType({ width: 599, height: 960, isTV: false })).toBe("mobile");
  });
});

describe("DeviceUtils", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mutablePlatform.isTV = false;
  });

  describe("getDeviceType", () => {
    it("应该在 Platform.isTV 为 true 时返回 tv（1920x1080 与小尺寸）", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.getDeviceType()).toBe("tv");

      mockedDimensions.get.mockReturnValue({ width: 412, height: 915, scale: 1, fontScale: 1 });
      expect(DeviceUtils.getDeviceType()).toBe("tv");
    });

    it("应该在非 TV 且短边 >= 600 时返回 tablet（含宽度 >= 1024 的横屏平板）", () => {
      mockedDimensions.get.mockReturnValue({ width: 1024, height: 768 });
      expect(DeviceUtils.getDeviceType()).toBe("tablet");

      mockedDimensions.get.mockReturnValue({ width: 1280, height: 800, scale: 1, fontScale: 1 });
      expect(DeviceUtils.getDeviceType()).toBe("tablet");

      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024, scale: 1, fontScale: 1 });
      expect(DeviceUtils.getDeviceType()).toBe("tablet");
    });

    it("应该在非 TV 且短边 < 600 时返回 mobile（含横屏手机）", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.getDeviceType()).toBe("mobile");

      mockedDimensions.get.mockReturnValue({ width: 412, height: 915, scale: 1, fontScale: 1 });
      expect(DeviceUtils.getDeviceType()).toBe("mobile");

      mockedDimensions.get.mockReturnValue({ width: 915, height: 412, scale: 1, fontScale: 1 });
      expect(DeviceUtils.getDeviceType()).toBe("mobile");
    });
  });

  describe("isTV", () => {
    it("应该在 TV 设备上返回 true", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.isTV()).toBe(true);
    });

    it("应该在非 TV 设备上返回 false（即使宽度 >= 1024）", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.isTV()).toBe(false);

      mockedDimensions.get.mockReturnValue({ width: 1280, height: 800, scale: 1, fontScale: 1 });
      expect(DeviceUtils.isTV()).toBe(false);
    });
  });

  describe("isMobile", () => {
    it("应该在移动设备上返回 true", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.isMobile()).toBe(true);
    });

    it("应该在非移动设备上返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 1024, height: 768 });
      expect(DeviceUtils.isMobile()).toBe(false);
    });
  });

  describe("isTablet", () => {
    it("应该在平板设备上返回 true", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      expect(DeviceUtils.isTablet()).toBe(true);
    });

    it("应该在非平板设备上返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.isTablet()).toBe(false);
    });
  });

  describe("supportsTouchInteraction", () => {
    it("应该在非 TV 设备上返回 true", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.supportsTouchInteraction()).toBe(true);
    });

    it("应该在 TV 设备上返回 false", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.supportsTouchInteraction()).toBe(false);
    });
  });

  describe("supportsRemoteControlInteraction", () => {
    it("应该在 TV 设备上返回 true", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.supportsRemoteControlInteraction()).toBe(true);
    });

    it("应该在非 TV 设备上返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.supportsRemoteControlInteraction()).toBe(false);
    });
  });

  describe("getMinTouchTargetSize", () => {
    it("应该为 mobile 设备返回 44", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.getMinTouchTargetSize()).toBe(44);
    });

    it("应该为 tablet 设备返回 48", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      expect(DeviceUtils.getMinTouchTargetSize()).toBe(48);
    });

    it("应该为 tv 设备返回 60", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.getMinTouchTargetSize()).toBe(60);
    });
  });

  describe("getOptimalFontSize", () => {
    it("应该为 mobile 设备返回基础大小 * 1.0", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.getOptimalFontSize(16)).toBe(16);
    });

    it("应该为 tablet 设备返回基础大小 * 1.1", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      expect(DeviceUtils.getOptimalFontSize(16)).toBe(18);
    });

    it("应该为 tv 设备返回基础大小 * 1.25", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.getOptimalFontSize(16)).toBe(20);
    });
  });

  describe("getOptimalSpacing", () => {
    it("应该为 mobile 设备返回基础间距 * 0.8", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.getOptimalSpacing(20)).toBe(16);
    });

    it("应该为 tablet 设备返回基础间距 * 1.0", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      expect(DeviceUtils.getOptimalSpacing(20)).toBe(20);
    });

    it("应该为 tv 设备返回基础间距 * 1.5", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.getOptimalSpacing(20)).toBe(30);
    });
  });

  describe("isLandscape", () => {
    it("应该在横屏模式下返回 true", () => {
      mockedDimensions.get.mockReturnValue({ width: 812, height: 375 });
      expect(DeviceUtils.isLandscape()).toBe(true);
    });

    it("应该在竖屏模式下返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.isLandscape()).toBe(false);
    });

    it("应该在宽高相等时返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 500, height: 500 });
      expect(DeviceUtils.isLandscape()).toBe(false);
    });
  });

  describe("isPortrait", () => {
    it("应该在竖屏模式下返回 true", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.isPortrait()).toBe(true);
    });

    it("应该在横屏模式下返回 false", () => {
      mockedDimensions.get.mockReturnValue({ width: 812, height: 375 });
      expect(DeviceUtils.isPortrait()).toBe(false);
    });
  });

  describe("getSafeColumnCount", () => {
    it("应该在 mobile 设备上返回安全列数", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      // minCardWidth = 120, maxColumns = 375 / 120 = 3.125 = 3
      expect(DeviceUtils.getSafeColumnCount(5)).toBe(3);
      expect(DeviceUtils.getSafeColumnCount(2)).toBe(2);
    });

    it("应该在 tablet 设备上返回安全列数", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      // minCardWidth = 140, maxColumns = 768 / 140 = 5.485 = 5
      expect(DeviceUtils.getSafeColumnCount(6)).toBe(5);
      expect(DeviceUtils.getSafeColumnCount(3)).toBe(3);
    });

    it("应该在 tv 设备上返回安全列数", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      // minCardWidth = 160, maxColumns = 1920 / 160 = 12
      expect(DeviceUtils.getSafeColumnCount(15)).toBe(12);
      expect(DeviceUtils.getSafeColumnCount(8)).toBe(8);
    });
  });

  describe("getAnimationDuration", () => {
    it("应该为 mobile 设备返回基础持续时间 * 1.0", () => {
      mockedDimensions.get.mockReturnValue({ width: 375, height: 812 });
      expect(DeviceUtils.getAnimationDuration(300)).toBe(300);
    });

    it("应该为 tablet 设备返回基础持续时间 * 1.0", () => {
      mockedDimensions.get.mockReturnValue({ width: 768, height: 1024 });
      expect(DeviceUtils.getAnimationDuration(300)).toBe(300);
    });

    it("应该为 tv 设备返回基础持续时间 * 1.2", () => {
      mutablePlatform.isTV = true;
      mockedDimensions.get.mockReturnValue({ width: 1920, height: 1080 });
      expect(DeviceUtils.getAnimationDuration(300)).toBe(360);
    });
  });
});