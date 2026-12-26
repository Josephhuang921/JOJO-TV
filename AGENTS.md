# JOJO TV 專案上下文

OrionTV 1.3.14 改版，App 顯示名稱 **JOJO TV**（不要叫 Orion），套件名 `com.oriontv` 保留（改了無法覆蓋安裝、設定遺失）。
後端 LunaTV 在 arm 容器 moontv-core:3002（<your-lunatv-domain>）。裝置：Android TV 機上盒。

## 改版原則
- 介面/操作參考 TVBox 經典 TV 慣例，不引入解析源；直播源僅 JOJO 2026-12-24 授權的 iptv-org 公開頻道額外分組。
- TVBox 不能直接調用 LunaTV（格式不相容），JOJO 已決定不做轉接層，繼續改本 App。
- 自動更新已關閉（只剩設定頁手動檢查），不要恢復自動檢查/彈窗。
- 廣告過濾：播放前刪 m3u8 廣告段（規則見 ~/lunatv-adproxy/server.py），**預設關閉**，設定頁手動開啟；失敗 fallback 原 URL，不可卡死。
- 返回上一頁還原捲動位置與焦點；直播上下條列式換台。

## 已知地雷（必讀 skill: react-native-tvos）
Pressable 靜態 style 按鈕全死、inline ref 無限迴圈、焦點鏈斷裂、zustand selector 無限 re-render、overscan 切邊、loading 黑幕遮畫面、watchdog 在 detail null 不啟動。完整清單在 ~/.gemini/config/skills/react-native-tvos/SKILL.md，改版紀錄在 docs/JOJO-MODIFICATIONS.md。

## 建置與交付
- arm 本機建置（aarch64，qemu 模擬 NDK，約 25 分鐘）：android/ 下 `./gradlew assembleRelease -PreactNativeArchitectures=armeabi-v7a,arm64-v8a`，PATH 需含 ~/.local node、ANDROID_HOME=~/Android/sdk、JAVA_HOME=java-17、EXPO_TV=1。
- 簽名：debug keystore（android/app/debug.keystore），**必須同簽名**才能覆蓋安裝不丟設定；versionCode 每版 bump。
- prebuild --clean 後靠 `yarn copy-config`（`scripts/copy-config.sh`）還原自訂原生檔；`versionCode` 在 `app.json` 遞增。
- APK 檔名：`JOJO-TV-v<N>.apk`。
- 交付：上傳 Google Drive「TV APK」資料夾（`rclone copy <apk> "gdrive:TV APK/"` 並驗證大小），同時放 ~/oriontv-adfilter/download/ 供 Tailscale 下載（service oriontv-download:8096）。
- 驗收：Jest 全過、ESLint 改動檔 0 errors、typecheck 0 新增；真機未驗證項明說。
- 分散編譯不划算：amd/gcp 只有 952MB RAM 會 OOM，不要搬。
