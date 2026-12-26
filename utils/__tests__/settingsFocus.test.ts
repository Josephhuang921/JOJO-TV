import fs from "fs";
import path from "path";
import {
  SettingsFocusStopKey,
  buildSettingsFocusLinks,
  buildSettingsFocusOrder,
  computeSettingsScrollTarget,
} from "../settingsFocus";

const REPO_ROOT = path.resolve(__dirname, "../..");

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");

describe("settingsFocus helpers and settings TV focus-chain regressions", () => {
  it("buildSettingsFocusOrder produces expected vertical sequence for TV Android with and without diagnostics", () => {
    expect(
      buildSettingsFocusOrder({ isMobile: false, isAndroid: true, hasDiagnostics: true })
    ).toEqual([
      "adfilter",
      "sourceHealth",
      "sourceHealthReset",
      "audioVolume",
      "playbackEngine",
      "remote",
      "api",
      "livestream",
      "update",
      "diagClear",
      "save",
    ]);

    expect(
      buildSettingsFocusOrder({ isMobile: false, isAndroid: true, hasDiagnostics: false })
    ).toEqual([
      "adfilter",
      "sourceHealth",
      "sourceHealthReset",
      "audioVolume",
      "playbackEngine",
      "remote",
      "api",
      "livestream",
      "update",
      "save",
    ]);

    expect(
      buildSettingsFocusOrder({ isMobile: false, isAndroid: false, hasDiagnostics: false })
    ).toEqual([
      "adfilter",
      "sourceHealth",
      "sourceHealthReset",
      "audioVolume",
      "playbackEngine",
      "remote",
      "api",
      "livestream",
      "save",
    ]);
  });

  it("buildSettingsFocusLinks creates an unbroken bidirectional chain from topNav to save and back", () => {
    const topNavHandle = 10;
    const order = buildSettingsFocusOrder({
      isMobile: false,
      isAndroid: true,
      hasDiagnostics: true,
    });
    const handles: Partial<Record<SettingsFocusStopKey, number>> = {
      adfilter: 101,
      sourceHealth: 102,
      sourceHealthReset: 103,
      audioVolume: 104,
      playbackEngine: 1045,
      remote: 105,
      api: 106,
      livestream: 107,
      update: 108,
      diagClear: 109,
      save: 110,
    };

    const links = buildSettingsFocusLinks(order, handles, topNavHandle);

    // Forward walk: adfilter -> ... -> save (and save self-locks down)
    let cur: SettingsFocusStopKey = order[0];
    const visitedDown: number[] = [handles[cur]!];
    for (let i = 1; i < order.length; i++) {
      const nextHandle = links[cur]?.nextFocusDown;
      expect(nextHandle).toBe(handles[order[i]]);
      cur = order[i];
      visitedDown.push(nextHandle!);
    }
    expect(visitedDown).toEqual(order.map((k) => handles[k]));
    expect(links.save?.nextFocusDown).toBe(handles.save);

    // Backward walk: save -> ... -> adfilter -> topNavHandle
    cur = order[order.length - 1];
    for (let i = order.length - 2; i >= 0; i--) {
      expect(links[cur]?.nextFocusUp).toBe(handles[order[i]]);
      cur = order[i];
    }
    expect(links.adfilter?.nextFocusUp).toBe(topNavHandle);
  });

  it("buildSettingsFocusLinks skips unmounted intermediate handles cleanly", () => {
    const order = buildSettingsFocusOrder({
      isMobile: false,
      isAndroid: true,
      hasDiagnostics: true,
    });
    const handles: Partial<Record<SettingsFocusStopKey, number>> = {
      adfilter: 101,
      sourceHealth: 102,
      sourceHealthReset: 103,
      audioVolume: 104,
      playbackEngine: 1045,
      remote: 105,
      api: 106,
      livestream: 107,
      update: 108,
      // diagClear intentionally missing (mid-mount)
      save: 110,
    };

    const links = buildSettingsFocusLinks(order, handles, 10);
    expect(links.update?.nextFocusDown).toBe(110);
    expect(links.save?.nextFocusUp).toBe(108);
  });

  it("computeSettingsScrollTarget accounts for contentOffsetY, subOffsetY, and clamps at 0", () => {
    expect(computeSettingsScrollTarget({ contentOffsetY: 8, sectionY: undefined })).toBeNull();
    expect(computeSettingsScrollTarget({ contentOffsetY: 8, sectionY: Number.NaN })).toBeNull();
    expect(computeSettingsScrollTarget({ contentOffsetY: 8, sectionY: 0, paddingTop: 24 })).toBe(0);
    expect(
      computeSettingsScrollTarget({ contentOffsetY: 8, sectionY: 320, subOffsetY: 110, paddingTop: 24 })
    ).toBe(414);
  });

  it("app/settings.tsx has no stray render-body scrollToSection calls and wires all sections, diagnostics, and save button", () => {
    const src = readRepoFile("app/settings.tsx");
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");

    // Only legitimate callers inside callbacks should invoke scrollToSection
    const calls = stripped.match(/scrollToSection\(/g) ?? [];
    expect(calls.length).toBe(4); // focusSection, handleDiagnosticsFocus, handleSectionLayout, handleDiagnosticsAreaLayout
    expect(stripped).not.toMatch(/^\s*scrollToSection\("(remote|api|livestream)"\);/m);

    // Build links helper and explicit section props
    expect(stripped).toContain("buildSettingsFocusOrder");
    expect(stripped).toContain("buildSettingsFocusLinks");
    expect(stripped).toContain("computeSettingsScrollTarget");
    expect(stripped).toContain("downTargetHandle={handles.adfilter}");

    // Every section in rawSections gets explicit vertical focus links + focus scroll
    for (const key of [
      "adfilter",
      "sourceHealth",
      "audioVolume",
      "playbackEngine",
      "remote",
      "api",
      "livestream",
      "update",
    ]) {
      expect(stripped).toContain(`focusLinks.${key}?.nextFocusUp`);
      expect(stripped).toContain(`focusLinks.${key}?.nextFocusDown`);
      expect(stripped).toContain(`focusSection("${key}")`);
    }

    // SourceHealth reset sub-button, diagnostics clear button, and save button
    expect(stripped).toContain("focusLinks.sourceHealthReset?.nextFocusUp");
    expect(stripped).toContain("focusLinks.sourceHealthReset?.nextFocusDown");
    expect(stripped).toContain('refFor("sourceHealthReset")');
    expect(stripped).toContain("focusLinks.diagClear?.nextFocusUp");
    expect(stripped).toContain("focusLinks.diagClear?.nextFocusDown");
    expect(stripped).toContain('refFor("diagClear")');
    expect(stripped).toContain("focusLinks.save?.nextFocusUp");
    expect(stripped).toContain("focusLinks.save?.nextFocusDown");
    expect(stripped).toContain('refFor("save")');
    expect(stripped).toContain("onFocus={handleSaveFocus}");

    // Single initial preferred focus on TV settings screen
    expect((stripped.match(/hasTVPreferredFocus=/g) ?? []).length).toBe(1);
    expect(stripped).toContain("hasTVPreferredFocus={isTV}");

    // Dynamic diagnostics layout tracking + TV ScrollView + mobile KeyboardAwareScrollView
    expect(stripped).toContain('handleDiagnosticsAreaLayout("trustDiagnostics"');
    expect(stripped).toContain('handleDiagnosticsAreaLayout("diagnostics"');
    expect(stripped).toContain("<ScrollView");
    expect(stripped).toContain("scrollEnabled={true}");
    expect(stripped).toContain("nestedScrollEnabled={true}");
    expect(stripped).not.toContain("<KeyboardAwareScrollView");
  });

  it("each settings section exposes focusable TV entry and forwards explicit nextFocus props", () => {
    const adFilter = readRepoFile("components/settings/AdFilterSection.tsx");
    expect(adFilter).toContain("nextFocusUp={nextFocusUp}");
    expect(adFilter).toContain("nextFocusDown={nextFocusDown}");
    expect(adFilter).toContain("onRegisterRef={onRegisterRef}");

    const sourceHealth = readRepoFile("components/settings/SourceHealthSection.tsx");
    expect(sourceHealth).toContain("nextFocusUp={nextFocusUp}");
    expect(sourceHealth).toContain("nextFocusDown={nextFocusDown}");
    expect(sourceHealth).toContain("nextFocusUp={resetNextFocusUp}");
    expect(sourceHealth).toContain("nextFocusDown={resetNextFocusDown}");
    expect(sourceHealth).toContain("onFocus={handleResetFocus}");
    expect(sourceHealth).toContain("ref={onRegisterRef}");
    expect(sourceHealth).toContain("ref={onRegisterResetRef}");

    const audioVolume = readRepoFile("components/settings/AudioVolumeSection.tsx");
    expect(audioVolume).toContain("nextFocusUp={nextFocusUp}");
    expect(audioVolume).toContain("nextFocusDown={nextFocusDown}");
    expect(audioVolume).toContain("onEntryHandleChange");
    expect(audioVolume).toContain("nextFocusLeft={prevMode ? handles[prevMode] : selfHandle}");
    expect(audioVolume).toContain("nextFocusRight={nextMode ? handles[nextMode] : selfHandle}");

    const playbackEngine = readRepoFile("components/settings/PlaybackEngineSection.tsx");
    expect(playbackEngine).toContain("nextFocusUp={nextFocusUp}");
    expect(playbackEngine).toContain("nextFocusDown={nextFocusDown}");
    expect(playbackEngine).toContain("onEntryHandleChange");
    expect(playbackEngine).toContain("nextFocusLeft={prevEngine ? handles[prevEngine] : selfHandle}");
    expect(playbackEngine).toContain("nextFocusRight={nextEngine ? handles[nextEngine] : selfHandle}");

    const remoteInput = readRepoFile("components/settings/RemoteInputSection.tsx");
    expect(remoteInput).toContain("nextFocusUp={nextFocusUp}");
    expect(remoteInput).toContain("nextFocusDown={nextFocusDown}");
    expect(remoteInput).toContain("onRegisterRef={onRegisterRef}");

    const apiConfig = readRepoFile("components/settings/APIConfigSection.tsx");
    expect(apiConfig).toContain("nextFocusUp={nextFocusUp}");
    expect(apiConfig).toContain("nextFocusDown={nextFocusDown}");
    expect(apiConfig).toContain("onRegisterRef={onRegisterRef}");

    const liveStream = readRepoFile("components/settings/LiveStreamSection.tsx");
    expect(liveStream).toContain("nextFocusUp={nextFocusUp}");
    expect(liveStream).toContain("nextFocusDown={nextFocusDown}");
    expect(liveStream).toContain("onRegisterRef={onRegisterRef}");

    const update = readRepoFile("components/settings/UpdateSection.tsx");
    expect(update).toContain("ref={onRegisterRef}");
    expect(update).toContain("onFocus={onFocus}");
    expect(update).toContain("nextFocusUp={nextFocusUp}");
    expect(update).toContain("nextFocusDown={nextFocusDown}");

    const trustDiag = readRepoFile("components/settings/TrustDiagnosticsSection.tsx");
    expect(trustDiag).toContain("accessible={false}");
  });
});
