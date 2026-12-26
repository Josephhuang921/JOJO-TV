import fs from "fs";
import path from "path";
import { UPDATE_CONFIG } from "@/constants/UpdateConfig";

const REPO_ROOT = path.resolve(__dirname, "../..");

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("JOJO TV v5 inline-ref loop prevention and rename checks", () => {
  it("app/ and components/ contain no inline ref callbacks or inline registerRef closures", () => {
    const dirs = [path.join(REPO_ROOT, "app"), path.join(REPO_ROOT, "components")];
    const files = dirs.flatMap(collectTsxFiles);
    expect(files.length).toBeGreaterThan(0);

    const forbiddenPatterns: { name: string; regex: RegExp }[] = [
      { name: "inline ref={(...)}", regex: /\bref=\{\s*\([^)]*\)\s*=>/g },
      { name: "ternary inline ref={... ? (...)=>", regex: /\bref=\{\s*[^}]*?\?\s*\([^)]*\)\s*=>/g },
      { name: "inline registerNode={(...)=>", regex: /\bregisterNode=\{\s*\([^)]*\)\s*=>/g },
      { name: "inline onRegisterRef={... (...)=>", regex: /\bonRegisterRef=\{\s*[^}]*\([^)]*\)\s*=>/g },
      { name: "inline registerRef: (...)=>", regex: /\bregisterRef:\s*\([^)]*\)\s*=>(?![ \t]*void\b)/g },
    ];

    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(REPO_ROOT, file);
      const raw = fs.readFileSync(file, "utf8");
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const p of forbiddenPatterns) {
        p.regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = p.regex.exec(stripped)) !== null) {
          const lineNum = stripped.slice(0, match.index).split("\n").length;
          const snippet = match[0].replace(/\s+/g, " ").slice(0, 80);
          violations.push(`${rel}:${lineNum} [${p.name}] ${snippet}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("TvTopNav uses useNodeHandles and shallow-compares before invoking onHandlesChange", () => {
    const src = readRepoFile("components/TvTopNav.tsx");
    expect(src).toContain("useNodeHandles");
    expect(src).toContain("areHandlesEqual");
    expect(src).toContain("refFor(item.key)");
    expect(src).toContain('refFor("logout")');
    expect(src).toContain("JOJO TV");
    expect(src).not.toContain("OrionTV");
  });

  it("CustomScrollView caches registerRef per itemKey and guards null detach", () => {
    const src = readRepoFile("components/CustomScrollView.tsx");
    expect(src).toContain("registerRefCacheRef");
    expect(src).toContain("getRegisterRef(itemKey)");
    expect(src).toMatch(/itemRefs\.current\.delete\(itemKey\);\s*return;/);
  });

  it("renames user-visible branding to JOJO TV v5 while preserving package ID and auto-update off", () => {
    const appJson = JSON.parse(readRepoFile("app.json"));
    expect(appJson.expo.name).toBe("JOJO TV");
    expect(appJson.expo.android.package).toBe("com.oriontv");
    expect(appJson.expo.scheme).toBe("oriontv");

    const stringsXml = readRepoFile("android/app/src/main/res/values/strings.xml");
    expect(stringsXml).toContain('<string name="app_name">JOJO TV</string>');

    const buildGradle = readRepoFile("android/app/build.gradle");
    expect(buildGradle).toContain("versionCode 37");
    expect(buildGradle).toContain("applicationId 'com.oriontv'");
    expect(buildGradle).toContain('versionName "1.3.14"');

    expect(UPDATE_CONFIG.AUTO_CHECK).toBe(false);
    expect(UPDATE_CONFIG.NOTIFICATION.TITLE).toBe("JOJO TV 更新");

    const sidebar = readRepoFile("components/navigation/TabletSidebarNavigator.tsx");
    expect(sidebar).toContain(">JOJO TV<");
    expect(sidebar).not.toContain(">OrionTV<");

    expect(readRepoFile("app/settings.tsx")).toContain("JOJO TV 改版 v37（基於 1.3.14）");
    expect(readRepoFile("components/settings/UpdateSection.tsx")).toContain(
      "JOJO TV 改版 v37（基於 1.3.14）"
    );
  });
});
