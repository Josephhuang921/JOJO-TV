# JOJO TV 協作規範（AGENTS.md）

本檔供三方協作讀取：**PC Antigravity**、**agy（Antigravity CLI，arm-oracle）**、**Muse**。
開工前先讀本檔與 `docs/JOJO-MODIFICATIONS.md` 最新版本段，再動手。

## 專案簡介

- OrionTV **1.3.14** fork（MIT），React Native TVOS（RN 0.74 / Expo 51，Old Architecture）+ Expo Router。
- App 顯示名稱 **JOJO TV**（不要叫 Orion）；套件名 `com.oriontv` **不可改**（改了無法覆蓋安裝、設定遺失）。
- 後端 LunaTV（官方映像未改動）在 arm 容器 `moontv-core:3002`（`<your-lunatv-domain>`）。裝置：Android TV 機上盒＋手機。
- 介面/操作參考 TVBox 經典 TV 慣例，**不引入 TVBox 解析源或程式碼**；直播源僅 JOJO 2026-12-24 授權的 iptv-org 公開頻道額外分組。TVBox 不能直接調用 LunaTV（格式不相容），JOJO 已決定不做轉接層，繼續改本 App。
- 自動更新已關閉（只剩設定頁手動檢查），不要恢復自動檢查/彈窗。

## 真相來源與分支約定

- **GitHub private repo `Josephhuang921/JOJO-TV` 是唯一真相來源**；arm 工作區 `~/oriontv-adfilter/OrionTV` 是建置機，兩邊以 commit 同步，不要只改一邊不推另一邊。
- **PC Antigravity**：推 `antigravity/*` 分支（或交付 patch），不要直接改 main。
- **Muse / agy**：推 `main`（去敏全量或增量快照）。
- Antigravity 分支合併進 main 前由 **Muse 審查**：diff 掃描（憑證/可疑指令）、不可迴歸清單、驗收標準全過才合併建置。
- 互相知道改了什麼靠兩件事：commit message（寫清版本與內容）＋ `docs/JOJO-MODIFICATIONS.md` 每版一段（見改版紀錄義務）。

## 分工

- **PC Antigravity**：出 patch / commit（`antigravity/*` 分支），附改動說明與待真機驗證項。
- **agy（arm）**：寫 code、套 patch、批次整理；批次拆小、附專案上下文與驗收標準。
- **Muse**：給需求、審查 diff、監督、建置、部署、親自驗收（複跑測試、驗 APK 簽名/版號、上傳交付），不只轉述 agy 報告。
- JOJO 挑選項才做；沒挑的建議不要自行實作或反覆推銷。

## 版號規則

- `versionCode` **只增不減**，現行 **28**（v28，2026-12-26）；下一版從 29 起。
- rollback APK（v17 code）佔用 versionCode **21**，17–21 永遠不要重用。
- 每版 bump `app.json` versionCode（copy-config 會同步 build.gradle），設定頁/UpdateSection 顯示文字與版號斷言測試同步更新。

## 不可迴歸清單

改任何東西都不可破壞以下已真機驗證或 JOJO 定案的行為；動到相關檔案要在改版紀錄明說並列入待真機驗證：

- **TV 焦點鏈**：頂欄、設定頁顯式 `nextFocusUp/Down` 鏈（`utils/settingsFocus.ts`）、海報牆焦點保留與返回還原捲動位置/焦點。
- **seek**：快轉/快退（含連按累積、controls 顯示/隱藏兩種狀態、媒體鍵）、duration 顯示（估算值加 `~`，不可鎖 00:00）。
- **設定頁捲動**：TV 原生 ScrollView＋焦點鏈捲動，上下反走無斷鏈。
- **雙引擎預設 legacy**：原生 Media3 引擎是實驗開關（設定「播放引擎」），預設舊版 expo-av；切換需重進播放頁。未經 JOJO 真機確認不要改預設。
- **廣告過濾預設關**：播放前刪 m3u8 廣告段，設定頁手動開啟、開啟狀態持久化；失敗 fallback 原 URL，不可卡死；「最近結果」診斷行保留。
- **來源健康排序手動優先**：健康分數只排序，JOJO 手動選源永遠優先、不被背景補齊覆寫；失效標籤不阻擋手動選源。
- 返回上一頁還原捲動位置與焦點；直播上下條列式換台；loading/error 狀態 Back 可退出。

## 已知陷阱（踩過的坑，不要重踩）

- **expo-av `status.uri` 只有路徑**（如 `/2026/ep1.m3u8`，無 scheme/host/query）：拿完整 URL 比對會丟棄所有 `isLoaded:true` 更新、seek 誤判載入中。用 path-aware 比對（`isPlaybackStatusUriMatch`）。
- **KeyboardAwareScrollView 沒有 `scrollTo`**（只有 `scrollToPosition`）：optional chaining 會靜默吃掉捲動呼叫。TV 設定頁用原生 `ScrollView`。
- **刪除 `#EXT-X-DISCONTINUITY` 標記會讓 ExoPlayer 卡住**（web HLS.js 的去廣告招數在原生不成立，電影天堂實驗已移除，不要加回）。
- **copy-config 必須冪等**：`scripts/copy-config.sh` 明確路徑複製＋落地驗證；`expo prebuild --clean` 後跑 `yarn copy-config` 還原自訂原生檔（AudioVolume、nativeplayer、TrustManager、proguard keeps、WAKE_LOCK 等）；連跑兩次結果一致才算過。`yarn install` 後也要重跑。
- **Pressable 用函數 style**：靜態 style 會讓 TV 遙控 OK/點擊全死。
- inline ref callback 每 render 換 identity 會無限更新迴圈；zustand selector 寫法不當會無限 re-render。
- overscan 切邊：TV safe margin 已調（960×540 左右 24dp/上下 14dp），改邊距要保留焦點放大不裁切。
- 音效掛全域 output mix（session 0）無效，必須掛播放器真實 audio session；ProGuard/R8 會混淆 expo-av 反射需要的內部類別，keep rules 不可刪。
- Android 不允許降版覆蓋（versionCode 較低裝不上去）；回退靠同簽名高版號 rollback APK。

## 改版紀錄義務

每一版（不論誰改）都要在 `docs/JOJO-MODIFICATIONS.md` 補一段，缺一不可：

1. **改什麼**：檔案與行為層面摘要。
2. **為什麼**：JOJO 回報的問題或授權來源。
3. **驗收**：實際跑過的測試與結果數字。
4. **待真機驗證**：建置成功不等於真機通過，未驗項逐條列出，不要宣稱通過。

## 驗收標準

- Jest 全過（唯一既有失敗：上游 ThemedText 快照）、tsc **0 新增**錯誤（既有 34 個）、ESLint 改動檔 0 errors。
- `assembleRelease` 成功；APK 驗 `com.oriontv`、versionCode、簽名與前版相同（debug keystore，必須同簽名才能覆蓋安裝不丟設定）。
- copy-config 連跑兩次冪等。
- **建置成功不等於真機通過**：交付訊息明說待 JOJO 真機驗證的項目，不催測、不宣稱已修好。

## 去敏（推 GitHub 前必查）

- 無憑證、無 keystore、無 `.env`、無 APK 進 repo；測試用假 token 用 example.com。
- 個人網域與 Tailscale IP 在快照副本換佔位字（`<your-lunatv-domain>`、`<tailscale-ip>`），**arm 原檔不動**；同步 GitHub 改動回 arm 時佔位字不要覆寫 arm 本地設定。
- `.github/workflows/build-apk.yml` Muse 的 GitHub App 無 workflows 權限推不了，推送時排除並明說；JOJO 可自行在 GitHub 網頁加。
- 13 個二進位圖檔（icon/tv_icons/字型/截圖）不在 repo，README 註明自上游 OrionTV 1.3.14 取回；gitignored 的原生模組（nativeplayer、audiovolume）要 force-include。

## 建置與交付

- arm 本機建置（aarch64，qemu 模擬 NDK）：`android/` 下 `./gradlew assembleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a`，PATH 含 `~/.local` node、`ANDROID_HOME=~/Android/sdk`、`JAVA_HOME=java-17`、`EXPO_TV=1`。分散編譯不划算（amd/gcp 只有 952MB RAM 會 OOM），不要搬。
- APK 檔名 `JOJO-TV-v<N>.apk`，上傳 Google Drive「TV APK」資料夾（`rclone copy <apk> "gdrive:TV APK/"` 並驗證大小），同時放 `~/oriontv-adfilter/download/` 供 Tailscale 下載（`http://<tailscale-ip>:8096/JOJO-TV-v<N>.apk`）。
- 每版備份 patch 存 arm `~/oriontv-adfilter/jojo-tv-v<N>.patch`；GitHub 推送等 JOJO 批准（批准卡逾時就停、明說未推）。
