import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const REPO_ROOT = path.resolve(__dirname, "../..");
const COPY_CONFIG_SCRIPT = path.join(REPO_ROOT, "scripts/copy-config.sh");

const CLEAN_MAIN_APPLICATION = `package com.oriontv

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactNativeHost
import com.facebook.soloader.SoLoader

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ReactNativeHostWrapper

class MainApplication : Application(), ReactApplication {
  override val reactNativeHost: ReactNativeHost = ReactNativeHostWrapper(
    this,
    object : DefaultReactNativeHost(this) {
      override fun getPackages(): List<ReactPackage> {
        // packages.add(AudioVolumePackage())
        return PackageList(this).packages
      }
    }
  )

  override fun onCreate() {
    super.onCreate()
    // OkHttpClientProvider.setOkHttpClientFactory(...)
    SoLoader.init(this, false)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }
}
`;

const CLEAN_SHARED_COOKIES = `package expo.modules.av.player.datasource;

import android.content.Context;
import expo.modules.av.ForwardingCookieHandler;
import okhttp3.JavaNetCookieJar;
import okhttp3.OkHttpClient;

public class SharedCookiesDataSourceFactory {
  public SharedCookiesDataSourceFactory(Context reactApplicationContext) {
    OkHttpClient.Builder builder = new OkHttpClient.Builder();
    builder.cookieJar(new JavaNetCookieJar(new ForwardingCookieHandler()));
    // builder.sslSocketFactory(compositeFactory, compositeTrustManager);
    OkHttpClient client = builder.build();
  }
}
`;

const CLEAN_BUILD_GRADLE = `react {
    // hermesCommand = ".../sdks/hermesc/%OS-BIN%/hermesc"
    hermesCommand = ".../sdks/hermesc/%OS-BIN%/hermesc"
}
android {
    defaultConfig {
        // versionCode 999
        versionCode 17
    }
}
// Ex: android.packagingOptions.pickFirsts += '**/SCCS/**'
dependencies {
    implementation("com.facebook.react:react-android")
}
`;

const CLEAN_STYLES_XML = `<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="AppTheme" parent="Theme.AppCompat.Light.NoActionBar">
    <item name="android:textColor">@android:color/black</item>
    <item name="colorPrimary">@color/colorPrimary</item>
    <item name="android:statusBarColor">#ffffff</item>
  </style>
  <style name="OtherStyle" parent="AppTheme">
    <item name="android:windowBackground">@android:color/white</item>
  </style>
</resources>
`;

function writeFixtureFile(root: string, relPath: string, content: string): string {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

function createFixtureProject(): string {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "copy-config-test-"));

  // Overlay sources (copied from real xml/ or minimal valid fixtures)
  writeFixtureFile(
    tmpRoot,
    "xml/AndroidManifest.xml",
    `<manifest><application android:networkSecurityConfig="@xml/network_security_config" /></manifest>\n`
  );
  writeFixtureFile(
    tmpRoot,
    "xml/res/xml/network_security_config.xml",
    `<network-security-config><base-config><trust-anchors><certificates src="system" /><certificates src="@raw/certum_trusted_network_ca" /><certificates src="@raw/certum_trusted_root_ca" /><certificates src="@raw/isrg_root_x1" /></trust-anchors></base-config></network-security-config>\n`
  );
  writeFixtureFile(tmpRoot, "xml/res/raw/certum_trusted_network_ca.pem", "CERT-NET\n");
  writeFixtureFile(tmpRoot, "xml/res/raw/certum_trusted_root_ca.pem", "CERT-ROOT\n");
  writeFixtureFile(tmpRoot, "xml/res/raw/isrg_root_x1.pem", "CERT-ISRG\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt", "package com.oriontv.audiovolume\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/audiovolume/AudioVolumePackage.kt", "package com.oriontv.audiovolume\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/audiovolume/AgcController.kt", "package com.oriontv.audiovolume\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerController.kt", "package com.oriontv.nativeplayer\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerView.kt", "package com.oriontv.nativeplayer\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerViewManager.kt", "package com.oriontv.nativeplayer\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerModule.kt", "package com.oriontv.nativeplayer\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/nativeplayer/NativePlayerPackage.kt", "package com.oriontv.nativeplayer\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/immersive/ImmersiveModule.kt", "package com.oriontv.immersive\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/immersive/ImmersivePackage.kt", "package com.oriontv.immersive\n");
  writeFixtureFile(tmpRoot, "xml/java/com/oriontv/network/CompositeTrustManager.kt", "package com.oriontv.network\n");
  writeFixtureFile(tmpRoot, "xml/proguard-rules.pro", "-keep class com.oriontv.network.CompositeTrustManager { *; }\n");

  // Android & node_modules targets
  writeFixtureFile(tmpRoot, "android/app/src/main/java/com/oriontv/MainApplication.kt", CLEAN_MAIN_APPLICATION);
  writeFixtureFile(tmpRoot, "android/app/src/main/res/values/styles.xml", CLEAN_STYLES_XML);
  writeFixtureFile(tmpRoot, "android/app/build.gradle", CLEAN_BUILD_GRADLE);
  writeFixtureFile(tmpRoot, "app.json", JSON.stringify({ expo: { android: { versionCode: 17 } } }, null, 2));
  writeFixtureFile(
    tmpRoot,
    "node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java",
    CLEAN_SHARED_COOKIES
  );

  return tmpRoot;
}

function runCopyConfig(root: string) {
  return spawnSync("sh", [COPY_CONFIG_SCRIPT], {
    env: { ...process.env, COPY_CONFIG_ROOT: root },
    encoding: "utf8",
  });
}

describe("scripts/copy-config.sh (items 17 & 19)", () => {
  const tempDirs: string[] = [];

  const trackTempDir = (dir: string) => {
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("patches clean project atomically, copies all overlays including ISRG + CompositeTrustManager, and is idempotent on rerun", () => {
    const root = trackTempDir(createFixtureProject());

    const first = runCopyConfig(root);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("MainApplication.kt(patched)");
    expect(first.stdout).toContain("SharedCookiesDataSourceFactory.java(patched)");
    expect(first.stdout).toContain("media3(patched)");
    expect(first.stdout).toContain("hermesCommand(patched)");
    expect(first.stdout).toContain("styles.xml(patched)");
    expect(first.stdout).toContain("versionCode(skip)");

    const mainApp = fs.readFileSync(
      path.join(root, "android/app/src/main/java/com/oriontv/MainApplication.kt"),
      "utf8"
    );
    expect(mainApp).toContain("import com.oriontv.audiovolume.AudioVolumePackage");
    expect(mainApp).toContain("import com.oriontv.nativeplayer.NativePlayerPackage");
    expect(mainApp).toContain("import com.oriontv.immersive.ImmersivePackage");
    expect(mainApp).toContain("import com.oriontv.network.CompositeTrustManager");
    expect(mainApp).toContain("packages.add(AudioVolumePackage())");
    expect(mainApp).toContain("packages.add(NativePlayerPackage())");
    expect(mainApp).toContain("packages.add(ImmersivePackage())");
    expect(mainApp).toContain("OkHttpClientProvider.setOkHttpClientFactory(");

    const dsf = fs.readFileSync(
      path.join(
        root,
        "node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java"
      ),
      "utf8"
    );
    expect(dsf).toContain('Class.forName("com.oriontv.network.CompositeTrustManager")');
    expect(dsf).toContain("builder.sslSocketFactory(compositeFactory, compositeTrustManager);");

    const gradle = fs.readFileSync(path.join(root, "android/app/build.gradle"), "utf8");
    expect(gradle).toContain('hermesCommand = ".../sdks/hermesc/linux64-bin/hermesc"');
    // Commented %OS-BIN% should remain untouched in comment
    expect(gradle).toContain('// hermesCommand = ".../sdks/hermesc/%OS-BIN%/hermesc"');
    expect(gradle).toContain('implementation("androidx.media3:media3-exoplayer:1.4.1")');
    expect(gradle).toContain('implementation("androidx.media3:media3-exoplayer-hls:1.4.1")');
    expect(gradle).toContain('implementation("androidx.media3:media3-datasource-okhttp:1.4.1")');

    const stylesXml = fs.readFileSync(
      path.join(root, "android/app/src/main/res/values/styles.xml"),
      "utf8"
    );
    expect(stylesXml).toContain('<item name="android:statusBarColor">#000000</item>');
    expect(stylesXml).toContain('<item name="android:navigationBarColor">#000000</item>');
    expect(stylesXml).toContain('<item name="android:windowLightStatusBar">false</item>');
    expect(stylesXml).toContain(
      '<item name="android:windowLightNavigationBar" tools:targetApi="27">false</item>'
    );
    expect(stylesXml).toContain(
      '<item name="android:navigationBarDividerColor" tools:targetApi="28">#000000</item>'
    );
    expect(stylesXml).toContain(
      '<item name="android:enforceNavigationBarContrast" tools:targetApi="29">false</item>'
    );
    expect(stylesXml).not.toContain('<item name="android:statusBarColor">#ffffff</item>');
    expect(stylesXml).toContain('<style name="OtherStyle" parent="AppTheme">');

    expect(
      fs.readFileSync(
        path.join(root, "android/app/src/main/java/com/oriontv/nativeplayer/NativePlayerPackage.kt"),
        "utf8"
      )
    ).toContain("package com.oriontv.nativeplayer");
    expect(
      fs.readFileSync(
        path.join(root, "android/app/src/main/java/com/oriontv/immersive/ImmersiveModule.kt"),
        "utf8"
      )
    ).toContain("package com.oriontv.immersive");
    expect(
      fs.readFileSync(
        path.join(root, "android/app/src/main/java/com/oriontv/immersive/ImmersivePackage.kt"),
        "utf8"
      )
    ).toContain("package com.oriontv.immersive");

    expect(
      fs.readFileSync(path.join(root, "android/app/src/main/res/raw/isrg_root_x1.pem"), "utf8")
    ).toBe("CERT-ISRG\n");
    expect(
      fs.readFileSync(
        path.join(root, "android/app/src/main/java/com/oriontv/network/CompositeTrustManager.kt"),
        "utf8"
      )
    ).toContain("package com.oriontv.network");

    // Second run must skip all patches without duplicating any lines
    const second = runCopyConfig(root);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("MainApplication.kt(skip)");
    expect(second.stdout).toContain("SharedCookiesDataSourceFactory.java(skip)");
    expect(second.stdout).toContain("media3(skip)");
    expect(second.stdout).toContain("hermesCommand(skip)");
    expect(second.stdout).toContain("styles.xml(skip)");
    expect(second.stdout).toContain("versionCode(skip)");

    const stylesXmlAfter = fs.readFileSync(
      path.join(root, "android/app/src/main/res/values/styles.xml"),
      "utf8"
    );
    expect(stylesXmlAfter).toBe(stylesXml);

    const mainAppAfter = fs.readFileSync(
      path.join(root, "android/app/src/main/java/com/oriontv/MainApplication.kt"),
      "utf8"
    );
    expect(mainAppAfter).toBe(mainApp);

    // No stray .copy-config.* temp files left behind
    const mainDirEntries = fs.readdirSync(path.join(root, "android/app/src/main/java/com/oriontv"));
    expect(mainDirEntries.some((f) => f.startsWith(".copy-config."))).toBe(false);
  });

  it("refuses symlink destination files and directories without writing outside project", () => {
    const root = trackTempDir(createFixtureProject());
    const outsideDir = trackTempDir(fs.mkdtempSync(path.join(os.tmpdir(), "copy-config-outside-")));
    const outsideFile = path.join(outsideDir, "secret.txt");
    fs.writeFileSync(outsideFile, "ORIGINAL_SECRET", "utf8");

    // Case 1: Symlink overlay file dst
    const manifestDst = path.join(root, "android/app/src/main/AndroidManifest.xml");
    fs.symlinkSync(outsideFile, manifestDst);
    const res1 = runCopyConfig(root);
    expect(res1.status).not.toBe(0);
    expect(res1.stderr).toContain("symlink");
    expect(fs.readFileSync(outsideFile, "utf8")).toBe("ORIGINAL_SECRET");

    // Case 2: Symlink patch target (SharedCookiesDataSourceFactory.java)
    fs.unlinkSync(manifestDst);
    const dsfPath = path.join(
      root,
      "node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java"
    );
    fs.unlinkSync(dsfPath);
    fs.symlinkSync(outsideFile, dsfPath);
    const res2 = runCopyConfig(root);
    expect(res2.status).not.toBe(0);
    expect(res2.stderr).toContain("symlink");
    expect(fs.readFileSync(outsideFile, "utf8")).toBe("ORIGINAL_SECRET");

    // Case 3: Symlink target directory (res/raw)
    fs.unlinkSync(dsfPath);
    fs.writeFileSync(dsfPath, CLEAN_SHARED_COOKIES, "utf8");
    const rawDir = path.join(root, "android/app/src/main/res/raw");
    fs.rmSync(rawDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(rawDir), { recursive: true });
    fs.symlinkSync(outsideDir, rawDir);
    const res3 = runCopyConfig(root);
    expect(res3.status).not.toBe(0);
    expect(res3.stderr).toContain("symlink");
    expect(fs.existsSync(path.join(outsideDir, "isrg_root_x1.pem"))).toBe(false);
  });

  it("ignores commented-out anchors and fails cleanly without leaving half-written files", () => {
    const root = trackTempDir(createFixtureProject());
    const dsfPath = path.join(
      root,
      "node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java"
    );
    const commentedOnlyDsf = `package expo.modules.av.player.datasource;
public class SharedCookiesDataSourceFactory {
  public SharedCookiesDataSourceFactory() {
    // OkHttpClient client = builder.build();
    /* OkHttpClient client = builder.build(); */
  }
}
`;
    fs.writeFileSync(dsfPath, commentedOnlyDsf, "utf8");

    const res = runCopyConfig(root);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("active anchor not found");
    // Original file must remain intact and no temp files left behind
    expect(fs.readFileSync(dsfPath, "utf8")).toBe(commentedOnlyDsf);
    const entries = fs.readdirSync(path.dirname(dsfPath));
    expect(entries.some((f) => f.startsWith(".copy-config."))).toBe(false);
  });

  it("repairs partial/interrupted MainApplication.kt state idempotently without duplicating existing imports", () => {
    const root = trackTempDir(createFixtureProject());
    const mainAppPath = path.join(
      root,
      "android/app/src/main/java/com/oriontv/MainApplication.kt"
    );

    // Partial state: AudioVolumePackage import already present, but packages.add & SSL hook missing
    const partialMain = CLEAN_MAIN_APPLICATION.replace(
      "import expo.modules.ReactNativeHostWrapper",
      "import expo.modules.ReactNativeHostWrapper\nimport com.oriontv.audiovolume.AudioVolumePackage"
    );
    fs.writeFileSync(mainAppPath, partialMain, "utf8");

    const res = runCopyConfig(root);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("MainApplication.kt(patched)");

    const repaired = fs.readFileSync(mainAppPath, "utf8");
    const avImportCount = (repaired.match(/import com\.oriontv\.audiovolume\.AudioVolumePackage/g) || [])
      .length;
    expect(avImportCount).toBe(1);
    expect(repaired).toContain("packages.add(AudioVolumePackage())");
    expect(repaired).toContain("import com.oriontv.nativeplayer.NativePlayerPackage");
    expect(repaired).toContain("packages.add(NativePlayerPackage())");
    expect(repaired).toContain("import com.oriontv.immersive.ImmersivePackage");
    expect(repaired).toContain("packages.add(ImmersivePackage())");
    expect(repaired).toContain("OkHttpClientProvider.setOkHttpClientFactory(");

    // Subsequent run skips cleanly
    const rerun = runCopyConfig(root);
    expect(rerun.status).toBe(0);
    expect(rerun.stdout).toContain("MainApplication.kt(skip)");
  });

  it("syncs versionCode from app.json into build.gradle idempotently while preserving comments", () => {
    const root = trackTempDir(createFixtureProject());
    writeFixtureFile(root, "app.json", JSON.stringify({ expo: { android: { versionCode: 37 } } }, null, 2));

    const first = runCopyConfig(root);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("versionCode(patched:17->37)");
    expect(first.stdout).toContain("versionCode=37");

    const gradle = fs.readFileSync(path.join(root, "android/app/build.gradle"), "utf8");
    expect(gradle).toContain("        versionCode 37");
    expect(gradle).toContain("// versionCode 999");

    const second = runCopyConfig(root);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("versionCode(skip)");
    expect(second.stdout).toContain("versionCode=37");
  });

  it("repairs partial styles.xml with light bars enabled idempotently", () => {
    const root = trackTempDir(createFixtureProject());
    const stylesPath = path.join(root, "android/app/src/main/res/values/styles.xml");
    fs.writeFileSync(
      stylesPath,
      `<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="AppTheme" parent="Theme.AppCompat.Light.NoActionBar">
    <item name="android:statusBarColor">#000000</item>
    <item name="android:navigationBarColor">#000000</item>
    <item name="android:windowLightNavigationBar" tools:targetApi="27">true</item>
  </style>
</resources>\n`,
      "utf8"
    );

    const first = runCopyConfig(root);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("styles.xml(patched)");
    const patched = fs.readFileSync(stylesPath, "utf8");
    expect(patched).toContain('<item name="android:windowLightStatusBar">false</item>');
    expect(patched).toContain(
      '<item name="android:windowLightNavigationBar" tools:targetApi="27">false</item>'
    );
    expect(patched).not.toContain(">true</item>");
    expect(patched).toContain(
      '<item name="android:navigationBarDividerColor" tools:targetApi="28">#000000</item>'
    );
    expect(patched).toContain(
      '<item name="android:enforceNavigationBarContrast" tools:targetApi="29">false</item>'
    );

    const second = runCopyConfig(root);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("styles.xml(skip)");
    expect(fs.readFileSync(stylesPath, "utf8")).toBe(patched);
  });

  it("refuses symlink styles.xml and fails when AppTheme anchor is commented out", () => {
    const root = trackTempDir(createFixtureProject());
    const outsideDir = trackTempDir(fs.mkdtempSync(path.join(os.tmpdir(), "copy-config-styles-")));
    const outsideFile = path.join(outsideDir, "styles.xml");
    fs.writeFileSync(outsideFile, CLEAN_STYLES_XML, "utf8");

    const stylesPath = path.join(root, "android/app/src/main/res/values/styles.xml");
    fs.unlinkSync(stylesPath);
    fs.symlinkSync(outsideFile, stylesPath);
    const resSym = runCopyConfig(root);
    expect(resSym.status).not.toBe(0);
    expect(resSym.stderr).toContain("symlink");
    expect(fs.readFileSync(outsideFile, "utf8")).toBe(CLEAN_STYLES_XML);

    fs.unlinkSync(stylesPath);
    fs.writeFileSync(stylesPath, `<resources><!-- <style name="AppTheme"> --></resources>\n`, "utf8");
    const resComment = runCopyConfig(root);
    expect(resComment.status).not.toBe(0);
    expect(resComment.stderr).toContain("active anchor not found");
  });
});
