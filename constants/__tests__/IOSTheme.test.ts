import fs from "fs";
import path from "path";
import { IOSTheme, computeMobileGridLayout } from "../IOSTheme";

const REPO_ROOT = path.resolve(__dirname, "../..");
const readRepoFile = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

describe("IOSTheme & mobile v6 layout checks", () => {
  it("uses exact iOS Dark Mode HIG palette values", () => {
    expect(IOSTheme.colors.systemBackground).toBe("#000000");
    expect(IOSTheme.colors.groupedBackground).toBe("#1C1C1E");
    expect(IOSTheme.colors.secondaryBackground).toBe("#2C2C2E");
    expect(IOSTheme.colors.accent).toBe("#0A84FF");
    expect(IOSTheme.colors.label).toBe("#FFFFFF");
    expect(IOSTheme.colors.secondaryLabel).toBe("rgba(235, 235, 245, 0.6)");
    expect(IOSTheme.colors.separator).toBe("rgba(84, 84, 88, 0.65)");
  });

  it("computes 3-column portrait and 4-5 column landscape grids without 0.85 fudge factor", () => {
    const portrait390 = computeMobileGridLayout(390, true);
    expect(portrait390.columns).toBe(3);
    expect(portrait390.horizontalPadding).toBe(16);
    expect(portrait390.columnGap).toBe(12);
    // (390 - 32 - 24) / 3 = 334 / 3 = 111.33 -> 111
    expect(portrait390.cardWidth).toBe(111);
    expect(portrait390.cardHeight).toBe(Math.round(111 * 1.5));
    const totalPortraitWidth =
      portrait390.horizontalPadding * 2 +
      portrait390.cardWidth * portrait390.columns +
      portrait390.columnGap * (portrait390.columns - 1);
    expect(totalPortraitWidth).toBeLessThanOrEqual(390);
    expect(390 - totalPortraitWidth).toBeLessThan(portrait390.columns);

    const landscape640 = computeMobileGridLayout(640, false);
    expect(landscape640.columns).toBe(4);
    expect(landscape640.cardHeight).toBe(Math.round(landscape640.cardWidth * 1.5));

    const landscape740 = computeMobileGridLayout(740, false);
    expect(landscape740.columns).toBe(5);
    expect(landscape740.cardHeight).toBe(Math.round(landscape740.cardWidth * 1.5));
  });

  it("shows all 5 tabs in requested Traditional Chinese order without filtering live", () => {
    for (const file of [
      "components/navigation/MobileBottomTabNavigator.tsx",
      "components/navigation/MobileTabContainer.tsx",
    ]) {
      const src = readRepoFile(file);
      expect(src).not.toContain("tab.key !== 'live'");
      expect(src).not.toContain('tab.key !== "live"');
      const labels = ["首頁", "直播", "收藏", "搜尋", "設定"];
      let lastIdx = -1;
      for (const label of labels) {
        const idx = src.indexOf(`label: "${label}"`);
        expect(idx).toBeGreaterThan(lastIdx);
        lastIdx = idx;
      }
      expect(src).toContain("IOSTheme.colors.accent");
      expect(src).toContain("IOSTheme.colors.tabBarBackground");
    }
  });
});
