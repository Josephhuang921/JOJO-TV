# JOJO 改版說明（OrionTV 1.3.14 廣告過濾與 TV 體驗優化）

- **基線版本**：OrionTV `1.3.14`（commit `41c7a60`）
- **套件名稱**：未變更（維持 `com.oriontv`）
- **改動範圍**：僅修改 OrionTV 工作目錄，未觸碰 LunaTV 本體，未複製任何 secret / token。

---

## 一、改動檔案清單

### 新增檔案
- `services/m3u8AdFilter.ts`：純 TypeScript HLS（m3u8）廣告過濾與遞迴解析引擎（無 React Native 相依，可於 Jest / Node / Hermes 一致執行）。
- `services/adFilterService.ts`：本機動態清單儲存（bounded LRU + TTL + 隨機 `id` / `token`）、loopback 路由註冊與超時/錯誤 fallback 服務。
- `stores/listStateStore.ts`：列表捲動位置（`scrollOffset`）、焦點項目穩定鍵（`focusedKey`）與搜尋結果快照 Store。
- `components/settings/AdFilterSection.tsx`：設定頁「播放前廣告過濾」繁體中文開關區塊。
- `services/__tests__/m3u8AdFilter.test.ts`：m3u8 過濾規則與邊界條件單元測試（完全離線）。
- `services/__tests__/adFilterService.test.ts`：本機路由安全驗證、快取淘汰、fallback 單元測試（完全離線）。
- `stores/__tests__/listStateStore.test.ts`：列表狀態儲存單元測試。
- `stores/__tests__/settingsStore.test.ts`：廣告過濾開關預設值與持久化單元測試。
- `docs/JOJO-MODIFICATIONS.md`：本說明文件。

### 修改檔案
- `services/tcpHttpServer.ts`：擴充路由前綴註冊（`/adfilter/`）、`HEAD` 回應支援、`remoteAddress` 傳遞、UTF-8 位元組長度 fallback、`startLocal()`（不強制依賴 WiFi/Ethernet IP）及 owner 參照保護；匯出單例 `sharedTcpHttpServer`，保留既有 port `12346` 與 `export default TCPHttpServer`。
- `services/remoteControlService.ts`：改用 `sharedTcpHttpServer` 與 `"remote"` owner，避免與廣告過濾服務搶佔 port `12346` 或互相停止。
- `services/storage.ts`：`AppSettings` 新增 `adFilterEnabled: boolean`（預設 `true`，舊設定缺少此欄位時亦視為開啟）。
- `stores/settingsStore.ts`：載入、修改與持久化 `adFilterEnabled`。
- `stores/playerStore.ts`：播放前非同步解析廣告過濾 URL（含 `_adFilterRequestId` 競態保護）；本機過濾清單播放失敗時**先自動改回原始 URL 重試**，不會誤標記播放源失效；修正 `playEpisode` 換集時避免對尚未掛載或更換來源的 `Video` 呼叫 `replayAsync()`。
- `hooks/useVideoHandlers.ts`：偵測到本機過濾清單錯誤時交給 `playerStore.handleVideoError` 靜默改回原始 URL。
- `app/play.tsx`：等待廣告過濾解析完成再渲染 `<Video>`（最長受 8 秒逾時保護）；返回鍵優先依序關閉選集/來源/倍速彈窗、控制列，最後才返回上一頁。
- `app/settings.tsx`：加入 `AdFilterSection`（繁體中文文案）；移除原本與 Android TV 原生焦點引擎衝突的手動 `useTVEventHandler` 索引追蹤。
- `constants/Colors.ts`：補齊深色護眼與高對比 TV 焦點設計 token（`surface`、`surfaceElevated`、`textMuted`、`focusBorder`、`focusGlow`、`overlayScrim`），保留既有 key。
- `components/settings/SettingsSection.tsx`：套用深色層次背景與清楚焦點外框／陰影。
- `components/StyledButton.tsx`：強化 TV 焦點框線、背景與陰影對比。
- `components/VideoCard.tv.tsx`：
  - 修正 `ratingContainer` 與 `yearBadge` 同在右上角互相重疊的問題（年份移至標題下方資訊列）。
  - 焦點框改到卡片外層 `cardFrame`（不被 `overflow: 'hidden'` 裁切），放大比例微調至 `1.07` 並加上清楚邊框與陰影。
  - 轉發 `ref` 與 `hasTVPreferredFocus` 到內層 `Pressable`，支援返回後精確還原焦點。
  - 調整電視觀看距離的字體與資訊層級，提示文字改繁體中文（「繼續觀看」）。
- `components/VideoCard.tsx`：補上 `onPressBeforeNavigate` 型別定義。
- `components/PlayerControls.tsx`：加大播放頁標題與時間字體、提高遮罩對比度與按鈕間距。
- `hooks/useTVRemoteHandler.ts`：
  - 修正彈窗開啟時未檢查 `showSourceModal` / `showSpeedModal` 導致方向鍵誤觸背景快進的問題。
  - 長按快進/快退間隔由 `200ms` 放寬為 `350ms`（避免跳太快），並在控制列或彈窗開啟時立即停止連續快進。
- `components/CustomScrollView.tsx`：
  - 移除會在捲動超過 `200px` 時攔截返回鍵改跳頂部的 `BackHandler`，統一各頁返回鍵行為。
  - 改為滿列與尾列一致靠左對齊（固定欄距），避免尾列卡片偏移導致方向鍵上下移動亂跳；行容器設 `overflow: 'visible'` 避免焦點放大被裁切。
  - 改用穩定 `keyExtractor` 並新增 `restoreKey` / `focusRestoreSignal` 支援捲動與焦點還原。
- `stores/homeStore.ts`：修正返回首頁時 `refreshPlayRecords()` 無條件重置 `contentData` / 進入 `loading` 的問題；「最近播放」改用靜默原地刷新，其他分類已有載入資料時不重設或截斷分頁列表。
- `app/index.tsx`、`app/search.tsx`、`app/favorites.tsx`：串接 `restoreKey`、`keyExtractor`、`focusRestoreSignal`、`registerRef` 與 `onItemFocus`；搜尋頁同步保存關鍵字與結果快照至 `useListStateStore`；首頁子分類標籤僅在無已存卡片焦點時套用 `hasTVPreferredFocus`。

---

## 二、廣告過濾規則與本地伺服器安全設計

### 過濾規則（參考 `lunatv-adproxy/server.py`）
1. **短區塊夾長區塊（規則 1）**：區塊總時長 `<= 30s`，且相鄰已存在區塊皆 `>= 120s`，刪除該區塊。
2. **少數路徑前綴（規則 2）**：全清單出現最多次之目錄前綴佔總切片數 `>= 80%` 時，若區塊總時長 `<= 60s` 且超過半數切片屬少數前綴，刪除該區塊。
3. **重複短少數前綴區塊（規則 3）**：在存在主片前綴（`>= 80%`）前提下，區塊總時長 `<= 60s`、首切片屬非主片前綴，且該首切片 URI 在各區塊首切片重複出現 `>= 3` 次，刪除該區塊。
4. **無 discontinuity 安全門檻（保守加強）**：整份 media playlist **完全沒有 `#EXT-X-DISCONTINUITY` 時不刪除任何切片**（僅絕對化 URI），避免無分段標記的正常多 CDN 清單誤刪。
5. **15% 總時長安全閥**：若所有區塊將被刪除，或預計刪除總時長 `> 15%` 總時長，整份清單保留不濾（`safetyTripped: true`），僅絕對化 URI。
6. **URI 絕對化**：所有相對切片路徑、`#EXT-X-KEY` 與 `#EXT-X-MAP` 內的 `URI="..."` 皆依最終回應 URL（含轉址後 URL）以純實作 `resolveUrl` 轉為絕對 URI，避免 React Native 環境下 `URL` polyfill 差異。
7. **Master playlist 遞迴處理**：支援 `#EXT-X-STREAM-INF`、`#EXT-X-MEDIA:`、`#EXT-X-I-FRAME-STREAM-INF:` 子清單遞迴抓取與過濾（上限深度 3、具循環保護）；單一子清單失敗時僅該子清單退回原始絕對 URI，不影響其餘畫質播放。
8. **直播清單保守取捨**：若 media playlist 缺少 `#EXT-X-ENDLIST` 且未標記 `#EXT-X-PLAYLIST-TYPE:VOD`，視為直播滑動視窗清單，**保守 fallback 回原始 URL**，避免靜態快取導致直播卡住或斷流。後續若需直播廣告過濾，建議改由具備定期重抓/動態 proxy 的獨立服務處理。

### 本地 HTTP server 安全設計（`services/tcpHttpServer.ts` + `services/adFilterService.ts`）
- **無任意 URL 代理端點**：不提供 `/proxy?url=...` 或任何轉發外部網址的路由，只提供 App 本機已解析並寫入記憶體的清單內容。
- **隨機 ID 與 Token 驗證**：路徑嚴格限定為 `/adfilter/<id>/<token>.m3u8`（`token` 為 32 位隨機 hex，以常數時間比對函式 `constantTimeEqual` 驗證），每次啟動不寫死任何 secret。
- **僅限本機 loopback**：若 socket 提供 `remoteAddress`，僅允許 `127.0.0.1`、`::1`、`::ffff:127.0.0.1`、`localhost`，其餘來源一律回傳 `403 Forbidden`。
- **僅支援 `GET` / `HEAD`**：其餘方法回傳 `405 Method Not Allowed`；回應皆附 `Cache-Control: no-store`。
- **記憶體上限**：快取最多保留 40 份、TTL 30 分鐘，超過自動淘汰最舊項目。
- **不破壞既有遙控輸入**：保留 port `12346` 與 `/`, `/message`, `/handshake` 路由行為；透過 owner 參照避免關閉遙控輸入時中斷正在播放的影片。
- **全鏈路 fallback**：任何 fetch 失敗、逾時（預設 8 秒）、解析異常、server 啟動失敗或 `expo-av` 載入本機過濾清單失敗，皆自動改回原始網址播放。

---

## 三、設定開關位置與行為

- 位置：**設定頁 →「播放前廣告過濾」**（位於最上方，方便遙控器直接操作）。
- 預設值：**開啟**（`adFilterEnabled: true`）。
- 持久化：儲存於 `AsyncStorage`（`mytv_settings` 下的 `adFilterEnabled` 欄位）；修改後按「保存設定」立即寫入。

---

## 四、TV 導覽與返回還原設計

- **方向鍵導覽**：
  - `CustomScrollView` 滿列與尾列統一靠左對齊、固定欄距，消除尾列偏移跳格問題。
  - 移除 `CustomScrollView` 內部的返回鍵跳頂攔截，統一各頁返回鍵行為。
  - `app/settings.tsx` 移除手動索引控制，交還給 Android TV 原生空間焦點引擎。
  - `useTVRemoteHandler.ts` 在所有播放彈窗開啟時停用背景快進/快退，並調整長按快進間隔為 `350ms`。
- **返回上一頁還原位置**：
  - 使用 `useListStateStore` 以穩定 `restoreKey` 記錄 `scrollOffset` 與 `focusedKey`。
  - 項目鍵使用穩定識別碼：首頁/搜尋為 `${source}+${id}`，收藏為 `${item.key}`。
  - 進入詳細頁/播放頁前保存當前捲動偏移與焦點鍵；返回時透過 `focusRestoreSignal` 觸發還原捲動位置與焦點項目；若資料刷新後原項目已不存在，自動 fallback 至第一筆項目而不報錯。
  - `homeStore.refreshPlayRecords()` 改為原地靜默更新「最近播放」，非最近播放分類已有資料時不清空列表，避免 `<CustomScrollView>` 被 unmount。

---

## 五、已知限制與真機待驗證項

### 已知限制
- **直播清單不做靜態改寫**：無 `#EXT-X-ENDLIST` 且非 `VOD` 的清單保守 fallback 原網址。
- **既有上游測試檔有 TS 型別警告**：`utils/__tests__/DeviceUtils.test.ts` 與 `utils/__tests__/ResponsiveStyles.test.ts` 在上游基線即存在 34 個型別錯誤，本次改版未修改這些檔案。
- **既有上游快照差異**：`components/__tests__/ThemedText-test.tsx` 在上游基線因深色預設顏色差異會產生 snapshot mismatch（`#11181C` vs `#ECEDEE`），本次未更動。
- **`socket.remoteAddress` 行為差異**：若特定 Android TV 版本上 `react-native-tcp-socket` 未填入 `remoteAddress`，仍由 32 位隨機 hex token 與嚴格路徑格式把關。
- **搜尋與列表狀態僅存記憶體**：App 完全關閉重開後會重設（屬於刻意設計，避免殘留過期位置）。

### 真機待驗證項（Android TV / `expo-av`）
1. `expo-av`（ExoPlayer）實際載入 `http://127.0.0.1:12346/adfilter/<id>/<token>.m3u8`（含 master + variant、AES-128 `#EXT-X-KEY`、`#EXT-X-MAP`）能否順利播放與 seek。
2. `remoteInputEnabled` 開啟與關閉兩種狀態下，廣告過濾皆能正常啟動本地 server，且關閉遙控輸入不影響播放中影片。
3. 刻意阻斷/逾時時，能否順暢 fallback 原網址播放而無長時間黑畫面。
4. 實機遙控器在首頁、搜尋、收藏、設定與播放頁（含各彈窗）的上下左右移動、長按連續快進、焦點外框亮度/陰影與返回鍵體驗。
5. 從首頁第 3 頁以上、搜尋結果列表、收藏列表進入詳情/播放再按返回，捲動位置與焦點是否準確還原。
6. TV 字體大小、卡片間距與深色對比在客廳觀看距離（2~3 公尺）是否舒適清晰。

---

## 六、上游更新重套 Patch 方式

本次所有改動皆保留在 working tree（未 commit），監督者可直接匯出 patch 備存：

```bash
# 1. 匯出本次完整改版 patch（intent-to-add 讓未追蹤新檔也進 diff）
git add -N components/settings/AdFilterSection.tsx docs/JOJO-MODIFICATIONS.md services/__tests__ services/adFilterService.ts services/m3u8AdFilter.ts stores/__tests__ stores/listStateStore.ts
git diff --binary > ../jojo-oriontv-1.3.14.patch
git reset

# 2. 未來上游更新後重套方式
git fetch origin
git checkout -b jojo-rebase <upstream-tag-or-commit>
git apply --check jojo-oriontv-1.3.14.patch
git apply jojo-oriontv-1.3.14.patch
# 若有衝突：使用 git apply --3way jojo-oriontv-1.3.14.patch 逐檔解決

# 3. 重套後驗證
yarn install --frozen-lockfile
yarn typecheck
yarn jest services/__tests__/m3u8AdFilter.test.ts services/__tests__/adFilterService.test.ts stores/__tests__/listStateStore.test.ts stores/__tests__/settingsStore.test.ts --ci --runInBand
```

---

## 七、改善盤點 A1–A8 實作紀錄

> 依盤點報告 `improvement_audit_plan.md` 實作全部 A 類低風險項目（A7 上鍵採用安全預設「顯示控制列」）。

### A1. 播放進度儲存與跨集數誤跳修正
- `stores/playerStore.ts`：
  - `loadVideo` 僅在 `playRecord?.index === episodeIndex + 1` 時套用 `play_time`。
  - `initialPosition` 改用 `position ?? initialPositionFromRecord`，避免明確傳入 `0` 被忽略。
  - `playEpisode` 覆蓋 `currentEpisodeIndex` 前立即儲存舊集進度（`immediate: true`）。
  - `seek` 後排程 `1500ms` 防抖儲存 seek 後秒數（`_seekSaveTimeout`）。
  - `reset()` 清除 `_seekTimeout` 與 `_seekSaveTimeout` 並重置 `isSeeking` / `seekPosition` / `progressPosition`。
- `app/play.tsx`：`AppState` 轉為 `background` / `inactive` 及 unmount cleanup（呼叫 `reset()` 前）立即儲存播放進度。

### A2. 錯誤提示與播放穩定性強化
- `stores/detailStore.ts`：`init()` 重置 `failedSources: new Set()`，避免暫時性失敗來源跨片永久拉黑。
- `stores/playerStore.ts`：新增 `_isSwitchingEpisode` 防重入旗標與 `try/finally`，並於 `handlePlaybackStatusUpdate` 在 `isResolvingAdFilter || _isSwitchingEpisode` 時提早 return，防止片尾自動切集重複觸發連跳。
- `app/play.tsx`：無 `detail` 且非載入中時顯示繁體中文錯誤畫面與「重試」「返回」按鈕，不再永遠卡在載入動畫。
- `components/SourceSelectionModal.tsx`：切換播放源時檢查集數長度（無可用集數則保留原源並 Toast；目標集數越界則改播最後一集並 Toast 提示）。

### A3. 收藏卡片導覽、排序與返回靜默刷新
- `app/favorites.tsx`：移除錯誤傳入的 `episodeIndex={1}` 與 `progress={0}`，使收藏卡片點擊回歸 `/detail`、長按不再誤彈「刪除觀看紀錄」；`useFocusEffect` 改於返回時執行 silent 重整（首次無資料仍正常 loading）。
- `components/VideoCard.tv.tsx`：非 `douban` 來源進 `/detail` 時一併傳入 `id`，加速偏好來源命中。
- `stores/favoritesStore.ts`：`fetchFavorites` 新增 `{ silent?: boolean }` 選項並恢復依 `save_time` 降冪排序；silent 模式失敗時不覆蓋既有列表。

### A4. 搜尋歷史接回與錯誤態改善
- `services/api.ts`：`deleteSearchHistory` 補上 `encodeURIComponent(keyword)`。
- `app/search.tsx`：
  - 接回 `SearchHistoryManager`：顯示橫向「最近搜尋」列與「清除」按鈕，搜尋成功後寫入歷史（讀寫失敗靜默降級）。
  - 搜尋輸入有文字時顯示清除輸入鈕（`X`）。
  - 搜尋錯誤態改用深色背景易讀警示色並附「重試」按鈕；有結果時顯示「找到 N 筆結果」。
  - 完整保留 `searchSnapshot` 與 `SEARCH_RESTORE_KEY` 返回還原機制。

### A5. `m3u8.ts` 查詢字串／超時／負快取與換源畫質標記
- `services/m3u8.ts`：改用 `isM3u8Url(url)` 支援 query string；加上 `4000ms` `AbortController` 超時（與外部 `signal` 聯動）；失敗與非 master 結果負快取 60 秒（外部主動 abort 不負快取）；匯出 `clearResolutionCache()` 供測試使用。
- `components/SourceSelectionModal.tsx`：讀取 `failedSources`，於換源按鈕顯示解析度（如 `1080p`）及「失效」標記與淡化樣式。

### A6. 選集分組同步、統一 `HH:MM:SS` 與控制列標籤
- `utils/formatTime.ts`（新增）：共用 `formatDuration`（支援 `HH:MM:SS` 及負值/`NaN` 防呆）。
- `components/EpisodeSelectionModal.tsx`：開啟彈窗時以 `useEffect` 同步目前集數所在分組。
- `components/SeekingBar.tsx`、`components/PlayerControls.tsx`：共用 `formatDuration`。
- `components/MediaButton.tsx`：新增可選 `label` prop（片頭/播放或暫停/下集/片尾/選集/倍速/換源），將 `timeLabel` 移出圖示上方改顯示於按鈕下方標籤列，避免遮蓋圖示。

### A7. 遙控器媒體鍵與暫停保留控制列
- `hooks/useTVRemoteHandler.ts`：
  - 支援 `playPause` 實體鍵切換播放/暫停並顯示控制列（控制列顯示/隱藏時皆有效）。
  - `up` 鍵顯示控制列（安全預設）。
  - 影片處於暫停狀態（`status?.isLoaded && !status.isPlaying`）時不自動隱藏控制列，恢復播放後重新啟動 5 秒倒數。
  - 保留 `anyModalOpen` 防護與 `LONG_SEEK_INTERVAL = 350ms`。

### A8. 消除冷啟動重複 `/api/server-config` 與首頁防呆／快取修正
- `stores/settingsStore.ts`：記錄 `serverConfigError`、`serverConfigUrl`（對應的 `apiBaseUrl`），並於 `finally` 清除已完成的 `serverConfigPromise`。
- `hooks/useApiConfig.ts`：直接由 `settingsStore` 狀態推導驗證結果，僅在已設定且無對應結果與進行中請求時觸發一次 `fetchServerConfig()`，避免冷啟動重複打 `/api/server-config`，同時保留未設定 API、錯誤 API 與重試路徑（相容 PR #290）。
- `stores/homeStore.ts`：
  - 播放紀錄 `progress` 加入 `total_time > 0` 除零防呆並 clamp 至 `[0, 1]`。
  - 初始載入與增量載入皆將實際 `hasMore = result.list.length !== 0` 寫回 `dataCache`；匯出 `clearHomeDataCache()` 供測試使用。
- `app/index.tsx`：首頁 API 設定錯誤態與資料載入錯誤態皆補上「重試」按鈕（呼叫 `fetchInitialData`）。

### 新增單元測試
- `stores/__tests__/playerStore.test.ts`（A1/A2）
- `stores/__tests__/detailStore.test.ts`（A2）
- `stores/__tests__/favoritesStore.test.ts`（A3）
- `services/__tests__/m3u8.test.ts`（A5）
- `stores/__tests__/homeStore.test.ts`（A8）
- `utils/__tests__/formatTime.test.ts`（A6）
- `services/__tests__/apiSearchHistory.test.ts`（A4）

---

## 八、B 類暫緩／未改清單（高風險、大改或需決策）

| 項目 | 未改理由 |
| --- | --- |
| **B1. 全 App 簡繁體統一 / i18n** | 牽涉 20+ 檔案、快照與產品策略（純轉繁 vs i18n）。 |
| **B2. 重啟 `NextEpisodeOverlay` 自動倒數切集 UI** | 上游已註解，需決策倒數秒數、取消焦點與 `outroStartTime` 優先序。 |
| **B3. 重啟 `VideoSourceSection` 自訂啟停來源** | 上游已註解，涉及多選 TV 焦點排版與全關防呆。 |
| **B4. 直播動態去廣告／頻道記憶／錯誤細分** | 滑動視窗需動態 proxy，生命週期與風險高；目前維持保守 fallback 原網址。 |
| **B5. 列表虛擬化與 `expo-image`** | 會衝擊尾列對齊與返回焦點還原；`expo-image` 需新增原生依賴並重跑 `prebuild`。 |
| **B6. 播放器核心替換／手動切 HLS 畫質／硬軟解** | 綁定 `expo ~51` / `expo-av ~14.0.7`，屬重大原生層改動。 |
| **B7. 跨集數進度與偏好跨裝置同步** | 需後端 LunaTV API 與 schema 變更。 |
| **B8. `detailStore` 搜尋併發重構與背景預載** | 易引入競態與焦點跳動，待實機評估 A5 效果後再議。 |
| **B9. 畫面比例切換與全域預設倍速** | 屬新功能與控制列空間取捨，需確認需求優先級。 |
| **B10. 上游既有 TS 測試檔與快照差異** | 上游基線即存在 34 個 TS 錯誤與 `ThemedText-test` 快照差異，修改無產品收益。 |

---

## 九、v2 改版紀錄：TV 10-foot UI 全面重排

> 針對真機實測 v1 的 4 項問題（overscan 切邊、分類列太擠橫向溢出、5 欄海報過大、片名單行截斷）進行 TV 端全面重排；**完整保留 v1 全部改動**（m3u8 廣告過濾、`listStateStore` 返回捲動與焦點還原、搜尋歷史、續播進度、播放彈窗返回鍵順序、`CustomScrollView` 靠左對齊與 `restoreKey` / `focusRestoreSignal` 機制）。mobile / tablet 維持既有導覽與版面路徑。

### 1. Overscan 安全邊界與純函式版面系統
- **新增 `constants/TvLayout.ts`**（無 React Native 相依，可離線單元測試）：
  - 安全邊界：左右各 `4%` 視窗寬（clamp `[24, 96]`），上下各 `3.5%` 視窗高（clamp `[16, 54]`）：
    - `1920×1080` → 左右 `77dp` / 上下 `38dp`，內容區 `1766×1004`
    - `1280×720` → 左右 `51dp` / 上下 `25dp`，內容區 `1178×670`
    - `960×540`（1080p xhdpi Android TV 實機常見 dp）→ 左右 `38dp` / 上下 `19dp`，內容區 `884×502`
  - 左側分類欄：`14.5%` 內容寬（clamp `[116, 268]`），位於需求 `13%–16%` 區間。
  - 海報牆欄寬計算 `computeGridCardLayout`：給定可用寬、欄數（固定 **6 欄**）、欄距、水平內距、外框預留空間（`8dp` = 2×(3px 框 + 1px padding)），保證 `rowWidth <= usableWidth`，海報嚴格 **2:3**：
    - `1920×1080` 首頁（含左側欄）：`slotWidth=225` / `cardWidth=217` / `cardHeight=326`；搜尋與收藏（全寬）：`slotWidth=272` / `cardWidth=264` / `cardHeight=396`
    - `960×540` 首頁：`slotWidth=111` / `cardWidth=103` / `cardHeight=155`；搜尋與收藏：`slotWidth=134` / `cardWidth=126` / `cardHeight=189`
  - 字級校準（線性映射 `960dp → 0.72`、`1920dp → 1.00`，clamp `[0.72, 1.05]`，繁中行高 `1.32–1.45×` 防上下裁字）：
    - `1920×1080`：導覽 `22` / 主分類 `18` / 子分類 `16` / 片名 `17`（兩行 `minHeight=48`） / 資訊列 `14`
    - `960×540`：導覽 `16` / 主分類 `14` / 子分類 `13` / 片名 `13`（兩行 `minHeight=36`） / 資訊列 `11`
- **新增 `components/TvSafeArea.tsx`**：提供 `<TvSafeArea>` 與 `useTvLayout()` hook；TV 時套用 overscan 安全內距（背景滿版、可選 `transparent` 供影片覆蓋層/彈窗使用），mobile/tablet 原樣透傳。
- **新增 `components/TvTopNav.tsx`**：共用頂部導覽（左：`OrionTV` 標誌 + `首頁`／`直播`／`收藏`／`搜尋`／`設定` 五項既有路由；右：當前分類/筆數或關閉/登出），清楚區分預設、選中（淡綠底 + 底部指示條）與焦點態（粗亮框 + 深綠底 + 白字）。

### 2. 各頁版面與互動調整
- **首頁 (`app/index.tsx`)**：`<TvSafeArea>` + `<TvTopNav>`；左側垂直主分類欄（繁中顯示映射，內部保留原 `category.title` / `tag` 不破壞快取鍵與 API 查詢）；右側頂部橫向子分類 chips（焦點自動 `scrollToIndex` 捲入可視範圍，不溢出右邊）+ **6 欄**海報牆；保留雙擊返回退出、API 錯誤/重試與 `hasSavedHomeFocus` 還原優先序。
- **海報卡 (`components/VideoCard.tv.tsx`、`components/VideoCard.tsx`)**：支援動態 `cardWidth` / `cardHeight` / `typeName`；外框焦點（`overflow: "visible"`、`scale: 1.06`）不被裁切；片名固定兩行高度（`numberOfLines={2}` + `minHeight`）；資訊列整合於片名下方顯示「年份 · ★ 評分 · 類型」，避免右上角重疊；續播進度條與「繼續觀看」徽章保留。
- **列表網格 (`components/CustomScrollView.tsx`)**：保留 v1 全部還原/左對齊機制，新增動態 `itemWidth`、`cardWidth`、`cardHeight`、`columnGap`、`rowGap`、`contentPadding*` props；TV 預設 6 欄與足夠 padding 容納放大與焦點光暈。
- **搜尋 (`app/search.tsx`) / 收藏 (`app/favorites.tsx`)**：TV 同步套用 `<TvSafeArea>` + `<TvTopNav>` + **6 欄**海報牆，保留搜尋歷史列、清除鈕、結果數、錯誤重試、`searchSnapshot` 與收藏 silent 重整。
- **直播 (`app/live.tsx`、`components/LivePlayer.tsx`)**：
  - 播放中遙控器：`↑`/`←` 上一台、`↓`/`→` 下一台（循環）、`OK/select` 開啟頻道列表；返回鍵先關列表再離開頁面。
  - 切台/開台資訊覆蓋層（安全區左下，**4 秒**自動隱藏）：顯示「第 N / 共 M 台」、完整頻道名（最多兩行）、分組徽章、上一台/下一台提示與底部操作提示列（`↑↓ 切台 · OK 頻道列表 · 返回 離開`），不常駐遮擋畫面。
  - 頻道列表改為**全安全區面板**（非右側 450px 窄側欄）：頂部含 `<TvTopNav>` 與關閉鈕（避免困在直播）、左欄分組垂直列表（含頻道數）、右欄 **3 欄**頻道格（`#序號` + 兩行頻道名 + 「播放中」標記）；開啟時自動切到目前頻道分組並捲動/聚焦該頻道，切換分組時聚焦目前播放頻道（若在該組）或該組第一台；未設定 `m3uUrl` / 載入中 / 無頻道皆有繁體中文提示與設定/首頁導引。
- **詳情 (`app/detail.tsx`)**：安全區內左右分區（左海報、右多行標題 + 資訊 chips + 立即播放/收藏 + 簡介）＋下方播放源與選集格狀列表。
- **播放 (`app/play.tsx`、`components/PlayerControls.tsx`、`components/SeekingBar.tsx`)**：影片維持滿版，控制列與 `SeekingBar` 套用安全邊界內距、標題支援兩行；錯誤畫面包覆 `<TvSafeArea>`；完整保留 v1 返回鍵順序與廣告過濾等待。
- **設定 (`app/settings.tsx`)**：TV 套用 `<TvSafeArea>` + `<TvTopNav>`，內容最大寬 `1120dp` 置中、`AdFilterSection` 維持最上方。
- **彈窗與 Toast**：`EpisodeSelectionModal`、`SourceSelectionModal`、`SpeedSelectionModal`、`LoginModal`、`RemoteControlModal`、`UpdateModal` 全面改為安全區內置中對話框（含捲動保護與清楚關閉鈕），保留 `SourceSelectionModal` 失效標記與集數防呆；`app/_layout.tsx` 為 `<Toast>` 設定 TV 安全邊界 `topOffset` / `bottomOffset`。

### 3. 新增／修改檔案清單（v2）
- **新增**：`constants/TvLayout.ts`、`constants/__tests__/TvLayout.test.ts`、`components/TvSafeArea.tsx`、`components/TvTopNav.tsx`、`docs/preview-v2.html`
- **預覽截圖（repo 外）**：`~/oriontv-adfilter/preview-v2/home.png`、`~/oriontv-adfilter/preview-v2/live.png`
- **修改**：`hooks/useResponsiveLayout.ts`、`components/CustomScrollView.tsx`、`components/VideoCard.tsx`、`components/VideoCard.tv.tsx`、`components/LivePlayer.tsx`、`components/PlayerControls.tsx`、`components/SeekingBar.tsx`、`components/EpisodeSelectionModal.tsx`、`components/SourceSelectionModal.tsx`、`components/SpeedSelectionModal.tsx`、`components/LoginModal.tsx`、`components/RemoteControlModal.tsx`、`components/UpdateModal.tsx`、`app/_layout.tsx`、`app/index.tsx`、`app/live.tsx`、`app/search.tsx`、`app/favorites.tsx`、`app/detail.tsx`、`app/play.tsx`、`app/settings.tsx`、`docs/JOJO-MODIFICATIONS.md`

### 4. 已知限制與真機待驗證項（v2）
- **未修改 `android/` 原生設定與簽名**，亦未建置 APK / 未 commit / 未 push。
- **原生空間焦點行為需真機驗證**：左側垂直分類欄 ↔ 右側子分類 chips ↔ 6 欄海報牆之間的方向鍵移動，以及直播分組欄 ↔ 3 欄頻道格之間的焦點切換，目前先依賴 Android TV 原生空間焦點引擎，未硬編碼 `nextFocus*`。
- **實機 DP 與 Overscan 驗證**：需在 JOJO 電視與機上盒實測 `960×540` / `1280×720` / `1920×1080` 實際回報 dp 下的字級舒適度與邊界留白（特別是焦點放大 `1.06×` 與外框光暈是否完全無裁切）。
- **直播 `OK/select` 與 `↑↓` 實體遙控器事件**：部分 Android TV 機上盒可能對 `select` / `dpad_center` 回報不同 `eventType` 或重複觸發，需實機確認。
- **Douban 列表無細項評分/類型欄位**：目前 `VideoCard.tv.tsx` 在有 `year` / `rate` / `typeName` 時會完整並列顯示；若 API 回傳缺少特定欄位則自動省略不留空白符號。
- **預覽圖限制**：`docs/preview-v2.html` 為 `1920×1080` 靜態比例示意（海報使用色塊＋文字，使用系統 `Droid Sans Fallback` 字型截圖），未模擬實機字型渲染與遙控器動畫。

---

## 十、v2 第二棒：播放卡 loading 修復紀錄

> 針對 JOJO 實測 v1 真機問題（進入播放無限卡在「正在加载视频」、且按返回鍵無法退出）進行根因修復。完整保留第九章 v2 介面改動（`TvSafeArea` / `TvTopNav` / 左側分類 / 6 欄海報牆 / 直播重排），未修改 `android/` 與簽名，未建置 APK，未 commit / push。

### 1. 根因確認（對應監督者定位鏈 a–f）
- **a（成立）**：`app/play.tsx` 僅在 `currentEpisode?.url && !isResolvingAdFilter` 時掛載 `<Video>`，`selectCurrentEpisode` 在 `isResolvingAdFilter` 為 `true` 時回傳 `undefined`。只要解析未結束，`<Video>` 永不掛載。
- **b（成立）**：`stores/playerStore.ts` 的 `loadVideo` 在呼叫 `_resolveEpisodeUrl` 前先設 `isLoading: false`，導致 `app/play.tsx` 原本僅在 `isLoading === true` 時啟動的 60 秒逾時未覆蓋解析階段；且逾時僅 `set({ isLoading: false })` + Toast，沒有 fallback、換源或錯誤 UI。
- **c（成立）**：`services/adFilterService.ts` 的 8 秒 `AbortController` 僅保護 `fetch`，`sharedTcpHttpServer.startLocal()` 在逾時保護之外；`services/tcpHttpServer.ts` 的 `ensureListening()` 無 listen 逾時，且 server `error` 觸發後未關閉/清除殘留 `this.server`；`stop()` 在 `isRunning === false` 時未清理 `startingPromise`。
- **d（成立）**：改寫後清單缺少結構驗證與供播前本機 URL 自檢；`android/app/src/main/AndroidManifest.xml` 已設定 `android:usesCleartextTraffic="true"`（非 cleartext 問題），若 RN `fetch` 轉址後 `resp.url` 不可靠、切片 404 或清單異常，ExoPlayer 內部重試期間 `onError` 可能長時間不觸發而無限 buffering。
- **e（成立）**：`app/play.tsx` 原本 `backAction` 在 loading / 錯誤狀態下仍會先檢查 `showControls`（隱藏看不見的控制列）；loading overlay 未設 `pointerEvents="none"` 與 `focusable={false}`，且根容器在 loading 期間未設定 `hasTVPreferredFocus`。
- **f（成立）**：`handleVideoError` 本機清單 fallback 後設 `isLoading: true` 依賴 `onLoad` 清除；若原 URL 亦慢或失敗但未觸發 `onError`，缺少第二層逾時保護與錯誤 UI。

### 2. 修法摘要
1. **Resolving 全程硬逾時（`services/adFilterService.ts`）**：以 `Promise.race` 包覆 `startLocal` + `fetch` + 遞迴解析 + 自檢（預設 `8000ms`，可注入測試參數），逾時回傳 `{ url: originalUrl, filtered: false, reason: "timeout" }`，其他錯誤回 `reason: "error"`。`playerStore._resolveEpisodeUrl` 加入 `finally` 確保不殘留 `isResolvingAdFilter: true`。
2. **`tcpHttpServer` 健壯化（`services/tcpHttpServer.ts`）**：新增 `DEFAULT_LISTEN_TIMEOUT_MS = 3000`；listen 逾時或 `error` 時關閉並清除殘留 `server` / `startingPromise` / `isRunning`，確保後續可重試；`stop()` 一律清理 pending timer、`startingPromise`（以 reject 通知等待者避免懸掛）與 `server`；保留既有 `activeOwners` 與路由行為。
3. **改寫清單驗證與 `#EXT-X-DISCONTINUITY-SEQUENCE` 處理（`services/m3u8AdFilter.ts`）**：
   - 新增 `validateMediaPlaylist` / `validateMasterPlaylist`：驗證 `#EXTM3U`、保留原有 `#EXT-X-ENDLIST`、切片/variant 數 `> 0`、URI 皆為絕對 `http(s)`。
   - 若實際移除 discontinuity 區塊，自動移除舊 `#EXT-X-DISCONTINUITY-SEQUENCE:` 標籤避免 ExoPlayer 序號不一致。
   - 驗證失敗不註冊本機清單，退回原始 URL（`reason: "validation_failed"`）。
4. **本機清單供播前自檢（`services/adFilterService.ts`）**：註冊後回傳前以 `defaultSelfCheckLocalPlaylist`（短逾時預設 `2000ms`，受總逾時剩餘預算限制，可注入 `selfCheck` 供測試）請求本機 URL，驗證 HTTP `200` 且內容以 `#EXTM3U` 開頭；master 清單自檢 master 本身。自檢失敗退回原始 URL（`reason: "self_check_failed"`）。
5. **播放 watchdog（`utils/playbackWatchdog.ts`、`stores/playerStore.ts`、`app/play.tsx`）**：
   - 移除既有 60 秒假逾時，改以單一 `PlaybackWatchdogController`（預設 `10000ms`），採「每個階段有界、每個新可播 URL 重新計時」策略（`app/play.tsx` 監聽 `playbackAttemptId` / `detail` / `currentEpisodeIndex` / `resolvedEpisodeUrl` / `isResolvingAdFilter`，皆呼叫 `watchdog.start(...)`，不再以 `updateSource` 沿用舊計時）。
   - 判定播放開始：`status.isLoaded && status.isPlaying`，或 `positionMillis` 推進超過基準（避免將續播 initialPosition seek 跳轉誤判為已開始播放）。
   - 逾時處置：
     - resolving 階段：watchdog `10s`（或 `resolvePlayableUrl` 硬逾時 `8s` 先到）仍未結束 → 取消解析並退回原 URL（重新 arm 完整 `10s`）。
     - resolving 結束確定可播 URL（本機過濾清單或原 URL）→ 重新 arm 完整 `10s` 給該 URL 開始播放。
     - 本機過濾清單逾時 → 自動切回原 URL 一次並顯示繁體中文 Toast（「廣告過濾播放異常」/「已自動改回原始網址播放」），由 `playbackAttemptId + 1` 與 URL 切換重新 arm 完整 `10s`。
     - 原 URL 逾時 → 停止 loading，顯示繁體中文錯誤 UI，提供「換源」「重試」「返回」三個可聚焦按鈕。
   - 換源走既有 `handleVideoError` 邏輯並加上上限 `MAX_AUTO_SOURCE_SWITCHES = 3` 防無限循環；已開始播放後解除 watchdog（短暫 buffering 不誤跳錯誤 UI）；明確暫停狀態不觸發逾時；換集/換源/重試/離開頁面重置。
   - **最壞等待時間說明（皆有界、不會無限等待）**：
     - 關閉廣告過濾或非 m3u8 URL：**10s**（單一原 URL）→ 錯誤 UI。
     - resolving 逾時／失敗直接退原 URL：**約 18s**（`8s` resolving 硬逾時 + `10s` 原 URL）；若 resolving 硬逾時未返回而由 watchdog 先取消，最壞 **20s**（`10s` resolving + `10s` 原 URL）→ 錯誤 UI。
     - resolving 完成回傳本機清單，但本機清單與原 URL 皆卡住：**約 28s**（`≤ 8s` resolving + `10s` 本機清單 + `10s` 原 URL）→ 錯誤 UI。
6. **返回鍵與遙控焦點（`app/play.tsx`、`hooks/useTVRemoteHandler.ts`）**：
   - 返回鍵順序抽為純函式 `resolvePlayBackAction`：`關閉彈窗（選集/來源/倍速） → 錯誤 UI 直接返回 → loading/resolving/無 URL 直接返回 → 播放中控制列顯示時隱藏控制列 → 其餘返回上一頁`。
   - Loading overlay 設 `pointerEvents="none"`、`focusable={false}`、`accessible={false}`、`importantForAccessibility="no-hide-descendants"`；TV 等待播放時根 `<ThemedView>` 取得 `hasTVPreferredFocus`。
   - `useTVRemoteHandler` 在 loading / resolving / 錯誤狀態下不再誤將 `showControls` 設為 `true`。
   - 未修改 `app/live.tsx`，直播頁「先關頻道列表再離開」行為維持不變。

### 3. 供播路線取捨（維持本機 HTTP server）
- 評估過改用 `react-native-blob-util`（已安裝）寫入 `file://` 清單，最終**維持本機 HTTP server**：
  1. 不同 Android TV 機上盒 ExoPlayer 版本對 `file://` HLS（特別是無正確 MIME type 的 master + 多子清單）相容性不一，可能引入新失敗模式且目前無真機 APK 迴圈驗證。
  2. `file://` 需管理多檔暫存建立與崩潰殘留清理；記憶體 store（上限 40 份、30 分鐘 TTL）無磁碟 I/O 問題。
  3. 本次卡死根因在於缺少硬逾時、listen 清理、驗證/自檢與 watchdog，而非 HTTP loopback 本身；補齊上述防線後任何異常皆會退回原 URL 播放（廣告過濾可能跳過，但不再卡死）。

### 4. 新增／修改檔案清單
- **新增**：`utils/playbackWatchdog.ts`、`utils/__tests__/playbackWatchdog.test.ts`、`services/__tests__/tcpHttpServer.test.ts`
- **修改**：`services/tcpHttpServer.ts`、`services/m3u8AdFilter.ts`、`services/adFilterService.ts`、`stores/playerStore.ts`、`hooks/useVideoHandlers.ts`、`hooks/useTVRemoteHandler.ts`、`app/play.tsx`、`services/__tests__/adFilterService.test.ts`、`services/__tests__/m3u8AdFilter.test.ts`、`stores/__tests__/playerStore.test.ts`、`docs/JOJO-MODIFICATIONS.md`

### 5. 真機待驗證項
1. 實機 ExoPlayer 載入本機過濾清單（含 master + variant、KEY/MAP）與正常播放、seek。
2. 模擬廣告過濾解析逾時 / 本機伺服器啟動失敗 / 清單自檢失敗時，是否順暢退回原 URL 播放。
3. 模擬慢速或失效原 URL 時，10 秒後是否出現「換源 / 重試 / 返回」錯誤 UI 且遙控焦點正常移動與操作。
4. loading / resolving / 錯誤 UI 狀態下按遙控返回鍵是否第一次就退出播放頁。
5. 正常播放後暫停與短暫 buffering 是否不會誤觸錯誤 UI。
6. （已修正）原為 resolving 計入總 10s，現已改為 resolving 與每個可播 URL（本機清單／原 URL）各自重新 arm 完整 10s；實機驗證慢速 CDN 於 resolving 逾時退回原 URL 後是否能順利播放且不再誤報。

---

## 十一、v3 改版紀錄：焦點／點選修復、播放保底、關閉自動更新與診斷資訊

> 針對 JOJO 真機實測 v2 的兩項阻斷問題（「所有選項都不能點選、沒反應」與「播放仍卡死 loading、8 秒解析逾時與 10 秒 watchdog 未生效」）進行根因修復，並依監督者決策關閉自動更新與預設關閉廣告過濾。未 commit、未建置 APK、未動 `android/app/debug.keystore`、未改 package name。

### 1. 焦點／點選全失效根因與修復
- **根因（100% 確定，`react-native-tvos 0.74.2-0` `Pressable.js:279-280, 382-395`）**：
  - `shouldUpdatePressed = typeof children === 'function' || typeof style === 'function'`。
  - 在 Android TV 上按下 `DPAD_CENTER` / `ENTER` 時，`ReactAndroidHWInputDeviceHelper.java:31-35` 送出 `eventType: "select"` 至 `TVFocusEventHandler`，而 `Pressable.js:390` 僅在內部 `focused === true` 時呼叫 `onPress`。
  - v2 新元件（`TvTopNav`、`TvCategoryItem`、`TvTagChip`、`LiveGroupRow`、`LiveChannelCell`、`SettingsSection`、`RemoteInputSection`）皆使用靜態陣列/物件 `style` 與 JSX `children`，導致 `shouldUpdatePressed === false`、內部 `focused` 永遠為 `false`，`onPress` 在 TV 上 **100% 永不觸發**。
- **次要根因與缺陷**：
  - `components/StyledButton.tsx` 原先將 `{...rest}` 展開在 `onFocus` / `onBlur` / `style` 之後，可能覆蓋內建 handler 與函式 `style`。
  - 所有 Modal（`LoginModal`、`UpdateModal`、`RemoteControlModal`、`EpisodeSelectionModal`、`SourceSelectionModal`、`SpeedSelectionModal` 與 `app/live.tsx` 頻道列表 Modal）關閉時仍常駐掛載。
  - `components/LivePlayer.tsx` loading overlay 缺少 `pointerEvents="none"` 與 `focusable={false}`。
  - `app/index.tsx` 無有效已存卡片或資料空時可能遺漏唯一初始焦點；`app/live.tsx` 若有重複 `channel.id` 可能有多個 `hasTVPreferredFocus`。
  - `stores/homeStore.ts` `loadMoreData` 在 `pageStart === 0` 缺少 in-flight guard；`components/CustomScrollView.tsx` 補上 `contentSize.height` 去重避免無增長時重複觸發 `onEndReached`。
- **修法**：
  - 所有 TV `<Pressable>` 明確設定 `focusable={true}` 並改用 `style={({ focused }) => [...]}` 函式；`StyledButton` 將 `{...rest}` 移至前面並合併 `onFocus`/`onBlur`。
  - 所有 Modal 關閉時 `return null`（`app/_layout.tsx` 亦改為條件掛載）。
  - 新增 `components/TvFocusGuide.tsx`（TV 渲染 `TVFocusGuideView`，非 TV 退回一般 `View`），為首頁、頂部導覽、直播頻道面板補齊主要接縫。
  - `components/TvSafeArea.tsx` 於 `transparent` 模式加入 `pointerEvents="box-none"`。
  - `components/PlayerControls.tsx` 裝飾進度條 `Pressable` 設 `focusable={false}`。
  - `components/settings/RemoteInputSection.tsx` 移除雙層巢狀 `Pressable`，焦點統一落在外層 `SettingsSection`，`Switch` 設 `focusable={false}`。

### 2. 播放卡死與 Watchdog 未生效根因與修復
- **Watchdog 未生效根因**：
  1. `app/play.tsx` 原先在 `!detail || store.episodes.length === 0 || currentEpisodeIndex < 0` 時直接 `watchdog.reset()` 不啟動；直接續播進 `/play` 時若 `detailStore.init()` 緩慢/懸掛，watchdog 永遠不會啟動。
  2. `watchdog` effect 依賴 `detail` 物件參考，背景更新來源時可能重複 `start()` 重置計時。
  3. `stores/playerStore.ts` `loadVideo` 多個失敗分支僅設 `isLoading: false` 未設 `playbackError`。
- **修法**：
  - **廣告過濾 v3 預設關閉與一次性遷移**：`AppSettings` 新增 `adFilterV3OptIn?: boolean`；fresh install 預設 `false`，已安裝 v1/v2 且 `adFilterEnabled: true` 但尚未 opt-in 者升級後首次讀取強制關閉並回寫；設定頁手動開啟才啟用並記住。關閉時不碰 `adFilterService` / `tcpHttpServer`。
  - **Watchdog 無條件有界**：進入 `PlayScreen` 即以 `stage: "detail"` 啟動（不依賴 `detail` 是否已設定），並以穩定 `lastWatchdogKeyRef` 去重避免重複 re-arm。
  - **返回鍵**：`resolvePlayBackAction` 改為「彈窗先關，其餘（含 `showControls`、loading、resolving、error、playing）第一次返回直接返回上一頁」。

### 3. 關閉自動更新（JOJO 指示）
- `constants/UpdateConfig.ts`：`AUTO_CHECK: false`。
- `app/_layout.tsx`：移除啟動自動呼叫 `checkForUpdate(true)` 的 `useEffect`（雙重防線）。
- `UpdateModal` 僅在手動點擊設定頁「檢查更新」且發現新版時條件掛載出現。
- 設定頁保留手動「檢查更新」按鈕並顯示「自動更新已關閉（避免官方更新覆蓋改版）」。

### 4. 診斷資訊與建置提醒
- 設定頁頂部與更新區明顯顯示 **`JOJO 改版 v3（OrionTV 1.3.14）`**。
- 新增 `LastPlaybackErrorManager` 與 `extractHostSafe`（`services/storage.ts`），持久化最近一次播放錯誤（時間、階段、訊息、來源/集數、host；**不存完整 URL/token**）。播放成功時**保留**最近錯誤以便事後排查，並於設定頁提供「清除紀錄」按鈕。
- **建置提醒（監督者處理）**：`android/` 未入版控，建置 v3 APK 時請務必 bump `android/app/build.gradle` 的 `versionCode`。

---

## 十二、v4 改版紀錄：頂部導覽焦點鏈修復、有聲無畫面根因修復、直播條列式換台與防閃退診斷

> 針對 JOJO 真機實測 v3 的問題（頂部導覽「設定/搜尋/收藏」移不到/點不到、廣告過濾關閉下仍「有聲音沒畫面」、直播選單操作不便、App 偶發閃退）進行根因修復。未 commit、未建置 APK、未動 `android/app/debug.keystore`、未改 package name、未改 `versionCode`（建置時由監督者 bump 至 `4`）。

### 1. 問題 1 根因與修復：頂部導覽焦點鏈斷裂
- **根因**：
  1. `components/TvTopNav.tsx` 原先僅以 `<TvFocusGuide autoFocus>` 包裝，完全未設 `nextFocusLeft/Right/Up/Down`。
  2. `app/index.tsx` 與 `app/live.tsx` 存在多個平行／巢狀的無 `destinations` `<TvFocusGuide autoFocus>`，在 `react-native-tvos 0.74.2-0`（`TVFocusGuideView.js:116-135`）下會將跨區焦點重導向到各區記憶節點，干擾 Android TV 原生空間搜尋。
  3. `TvTopNav` 的 `leftCluster` / `navList` 原先未設 `flexShrink: 0`，在小 dp 視窗（如 `960×540`）搭配較長 `rightLabel` 或登出按鈕時，右側導覽項（「收藏/搜尋/設定」）可能被壓縮或擠偏。
  4. `app/index.tsx` 的 `tagBarWrapper` 設 `overflow: "hidden"`，且各內容區與頂部導覽之間缺乏明確 `nextFocusUp/Down` 接縫。
  5. `components/settings/RemoteInputSection.tsx` 同時用 `SettingsSection` `onPress` 與 `useTVEventHandler` 處理 `select`，造成 OK 鍵雙重切換。
  6. `app/search.tsx` 的 `inputContainer` 以 `<TouchableOpacity>` 包裹 `<TextInput>`，TV 遙控器焦點易卡在容器。
- **修法**：
  - 新增 `utils/tvFocus.ts`（`getSafeNodeHandle` 安全取得掛載後 node handle）。
  - 重寫 `components/TvTopNav.tsx`：移除 `<TvFocusGuide autoFocus>`；改用 callback ref + state 儲存掛載後 handle，明確串成**非循環**左右鏈 `首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定 [-> rightSlot -> 登出]`；提供 `downTargetHandle` 與 `onHandlesChange`；`navList` / `brand` 設 `flexShrink: 0` 防小螢幕擠壓；所有 `Pressable` 明確 `focusable={true}`、函式 `style` 與函式 `children`。
  - 修正 `components/TvFocusGuide.tsx`：過濾 `null` 後僅在至少一個有效節點時才傳 `destinations`，避免以空陣列清掉原生目標。
  - 逐頁移除無 `destinations` 的 `<TvFocusGuide autoFocus>` 並補齊明確 `nextFocusUp/Down/Left/Right` 接縫；`app/index.tsx` `tagBarWrapper` 改 `overflow: "visible"`；`app/search.tsx` 移除多餘 `<TouchableOpacity>`；`RemoteInputSection.tsx` 移除重複 `useTVEventHandler`。

### 2. 問題 2 根因與修復：播放卡住「有聲音沒畫面」（與上游 `41c7a60` 對照）

| 項目 | 上游 `41c7a60` | v3 現況 | 結論 | v4 處置 |
| --- | --- | --- | --- | --- |
| `stores/playerStore.ts` `selectCurrentEpisode` | `return episode;`（穩定參考） | `return { ...episode, url: playableUrl };`（每次新物件） | **確定（最高嫌疑）**：`zustand ^5.0.6` 使用 `React.useSyncExternalStore` + `Object.is` 比較，必觸發無限 re-render / `Maximum update depth exceeded`；原生音訊執行緒照播但 JS 畫面卡死/崩潰 | **修復**：`selectCurrentEpisode` 改回傳原始穩定參考；新增原始字串 selector `selectPlayableEpisodeUrl` |
| `stores/playerStore.ts` `loadVideo` / `isLoading` | `set({ isLoading: false, ... })` | 先 `set` 新集數（未清舊 `resolvedEpisodeUrl`）再 `await _resolveEpisodeUrl` | **可能**：可能殘留舊 URL 或二次 render/remount | **修復**：關閉廣告過濾或非 m3u8 時於同一次 `set()` 原子寫入 `resolvedEpisodeUrl` 與 `isResolvingAdFilter: false` |
| `stores/playerStore.ts` `handlePlaybackStatusUpdate` & `app/play.tsx` loading 層 | 僅依賴 `onLoad` 清除 `isLoading` | `onLoadStart` 會將 `isLoading` 設回 `true`；80% 黑幕 `loadingContainer` 永久蓋住 `<Video>` | **確定（直接遮畫面）**：音訊繼續播但黑幕不消失 | **修復**：`isPlaying` 與 `onReadyForDisplay` 立即清 `isLoading: false`；透過 `shouldShowVideoLoadingOverlay` 於首幀/播放開始後**條件卸載** loading 層 |
| `hooks/useVideoHandlers.ts` `onLoad` / `videoProps` | 無 seek 上界與去重、傳空 `posterSource` | 同上游 | **確定（風險）**：異常/`NaN`/超長續播 seek 可能卡住 ExoPlayer；空 `posterSource` 與不穩定物件參考風險 | **修復**：抽 `clampInitialSeekPosition` 每集只 seek 一次且有界；`useMemo` 穩定 `source`；空 `poster` 不傳 `posterSource`；補 `onReadyForDisplay` |
| `components/PlayerControls.tsx` 覆蓋層 | `rgba(0,0,0,0.4)` 全屏半透明 | `rgba(0,0,0,0.56)` 全屏半透明 | **輕微** | **修復**：根容器透明，僅上下條帶保留半透明底 |
| `app/play.tsx` 返回鍵與 Watchdog | 返回先關控制列；60s 假逾時 | 彈窗先關其餘直接返回；10s 分階段 watchdog | 正常播放不誤 pause | **保留並加固**：`hasStartedPlayback` 後立即 reset watchdog，絕不遮畫面或呼叫 pause/stop |
| `components/LivePlayer.tsx` | 簡單 `<Video>` + `buffering` 黑幕 | 同結構 | **可能（直播同病）** | **修復**：穩定 `useMemo` `source`、補 `onReadyForDisplay`、`hasStartedPlayback` 後不再蓋黑幕 |
| 廣告過濾關閉路徑 | 無 | `adFilterV3OptIn` 預設 `false` 並一次遷移關閉 | **已排除**（關閉時不碰 `adFilterService` / `tcpHttpServer`） | **維持並加測試** |
| `android/app/build.gradle` & `AndroidManifest.xml` | `usesCleartextTraffic="true"` | 未變更，`versionCode 3` | **已排除** | 不動 `android/` |

### 3. 逐頁焦點路徑清單（v4）

| 頁面 | 初始焦點（唯一） | 頂部導覽左右鏈 | 內容 <-> 導覽上下接縫 | 彈窗進出 | 返回鍵行為 |
| --- | --- | --- | --- | --- | --- |
| **首頁 (`app/index.tsx`)** | 有效已存海報卡 > 第一顆子分類 chip > 選中分類 > 頂部「首頁」 | 首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定（<-> 登出） | 導覽↓ → 子分類/首張卡/分類欄；分類第一項↑ → 首頁；子分類↑ → 首頁、↓ → 首張卡；海報第一列↑ → 子分類/首頁、第一欄← → 選中分類 | 無 | 2 秒內雙擊返回退出 App |
| **直播 (`app/live.tsx`)** | 播放態全屏持焦（無頻道時「前往設定」）；選單開啟時聚焦目前播放頻道列（無則第一台） | 首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定 <-> 關閉 | 導覽/關閉↓ → 當前頻道列；分組第一項↑ → 直播、→ → 當前頻道列；頻道第一列↑ → 直播、每列← → 選中分組；上下邊界停住 | OK 開啟半透明單欄垂直選單；選台確認後關閉回全屏播放 | 選單開：關閉選單；選單關：離開直播頁 |
| **收藏 (`app/favorites.tsx`)** | 有效已存卡片 > 第一張卡（無收藏則頂部「收藏」） | 首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定 | 導覽↓ → 第一張卡；第一列↑ → 收藏 | 無 | 返回上一頁 |
| **搜尋 (`app/search.tsx`)** | 有效已存結果卡 > 搜尋按鈕 | 首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定 | 導覽↓ → 搜尋鈕；輸入框 <-> 清除鈕 <-> 搜尋鈕 <-> QR 鈕（↑皆回搜尋）；結果第一列↑ → 搜尋鈕 | `RemoteControlModal` 關閉時 `return null` | 返回上一頁 |
| **設定 (`app/settings.tsx`)** | 「播放前廣告過濾」區塊 | 首頁 <-> 直播 <-> 收藏 <-> 搜尋 <-> 設定 | 導覽↓ → 廣告過濾區塊；廣告過濾↑ → 設定；其餘區塊/清除診斷/儲存設定垂直連通 | 無 | 返回上一頁 |
| **詳情 (`app/detail.tsx`)** | 「立即播放」（無集數則「加入收藏」；錯誤/空則「返回」） | 頂部精簡「返回」鈕 | 返回↓ → 立即播放/加入收藏；立即播放/加入收藏↑ → 返回；向下進入播放源與選集 | 無 | 返回上一頁 |
| **播放 (`app/play.tsx`)** | 等待時根容器持焦；控制列開時「播放/暫停」；錯誤時「換源」（無詳情則「重試/返回」） | 無頂部導覽 | 控制列橫向按鈕列，無陷阱 | 選集/來源/倍速彈窗關閉時 `return null` | 彈窗先關；其餘第一次返回直接離開播放頁 |

### 4. 直播選單改版：單欄垂直條列式換台
- 保留左側分組垂直欄，右側改為**單欄垂直條列頻道清單**（移除 3 欄格狀 `TV_LIVE_GRID_COLUMNS`）。
- 上下鍵移動選台（到邊界停住，不循環），長列表自動 `scrollToIndex` 跟隨焦點；**僅按 OK 鍵才換台**並自動關閉選單回全屏播放。
- 視覺區分明確：「播放中」列有左側綠條 + 淡綠底 + 「播放中」徽章；「焦點」列有粗亮綠框 + 高對比亮底 + 粗白字。
- 半透明左側抽屜式面板，右側仍可看到直播畫面，關閉後完全卸載 `Modal`。

### 5. App 閃退排查、ErrorBoundary 與診斷
- **閃退根因排序**：
  1. **【確定】`stores/playerStore.ts` `selectCurrentEpisode` 在 Zustand v5 下每次回傳新物件** → `useSyncExternalStore` 無限 re-render / `Maximum update depth exceeded`。
  2. **【確定】API 資料形狀假設**（`services/api.ts` `searchVideo`、`stores/homeStore.ts`、`stores/detailStore.ts`、`app/search.tsx`、`app/favorites.tsx`、`app/play.tsx` / `app/detail.tsx` 的 `id.toString()` 與 `.map/.filter/.length`）。
  3. **【確定】`components/VideoLoadingAnimation.tsx` unmount 未呼叫 `composite.stop()`**，每次進出播放頁洩漏 9 個無限 `Animated.loop`。
  4. **【可能】`app/play.tsx` 路由參數 `parseInt` 產生 `NaN` / 負數**（已以 `parseSafeNonNegativeInt` 防護）。
  5. **【可能】`services/tcpHttpServer.ts` 異常長請求 header 無上限與 `socket.write/end` 未保護例外**（已加 16KB 上限與 `try/catch`）。
  6. **【待真機 logcat 驗證】** 原生層（`expo-av` / `react-native-tcp-socket` / `reanimated` / `gesture-handler`）與海報牆記憶體佔用。
- **ErrorBoundary 與全域錯誤紀錄**：
  - 新增 `utils/errorLog.ts`（`AppErrorLogManager`，持久化最近 10 筆錯誤至 AsyncStorage，自動脫敏移除完整 URL 與 token/key/sig 等參數）與 `installGlobalErrorHandlers()`（捕捉 `ErrorUtils` 與 `unhandledrejection`，先記錄後**不吞掉致命錯誤**，繼續委派給預設 handler）。
  - 新增 `components/AppErrorBoundary.tsx`（含可聚焦「重試」與「返回首頁」按鈕，函式 `style`），包裹 `app/_layout.tsx` 全域及 `app/index.tsx`、`app/live.tsx`、`app/play.tsx` 關鍵頁。
  - 設定頁診斷區擴充顯示最近 App / JS / 播放錯誤，無錯誤顯示「無」，並提供可聚焦「清除診斷」按鈕。

### 6. 版本字樣與建置提醒
- 設定頁頂部橫幅與更新區已更新為 **`JOJO 改版 v4（OrionTV 1.3.14）`**。
- **建置提醒（監督者處理）**：建置 v4 APK 時請務必 bump `android/app/build.gradle` 的 `versionCode` 至 `4`；本次未動 `android/` 與 `debug.keystore`。

### 7. 新增／修改檔案清單（v4）
- **新增**：`utils/tvFocus.ts`、`utils/errorLog.ts`、`utils/playbackHelpers.ts`、`components/AppErrorBoundary.tsx`、`utils/__tests__/playbackHelpers.test.ts`、`utils/__tests__/errorLog.test.ts`、`stores/__tests__/v4FocusAndStability.test.ts`
- **修改**：`components/TvTopNav.tsx`、`components/TvFocusGuide.tsx`、`components/CustomScrollView.tsx`、`components/VideoCard.tsx`、`components/VideoCard.tv.tsx`、`components/PlayerControls.tsx`、`components/LivePlayer.tsx`、`components/VideoLoadingAnimation.tsx`、`components/settings/SettingsSection.tsx`、`components/settings/AdFilterSection.tsx`、`components/settings/RemoteInputSection.tsx`、`components/settings/UpdateSection.tsx`、`constants/UpdateConfig.ts`、`hooks/useVideoHandlers.ts`、`hooks/useTVRemoteHandler.ts`、`services/api.ts`、`services/tcpHttpServer.ts`、`stores/playerStore.ts`、`stores/homeStore.ts`、`stores/detailStore.ts`、`utils/playbackWatchdog.ts`、`components/EpisodeSelectionModal.tsx`、`components/SourceSelectionModal.tsx`、`components/SpeedSelectionModal.tsx`、`app/_layout.tsx`、`app/index.tsx`、`app/live.tsx`、`app/favorites.tsx`、`app/search.tsx`、`app/settings.tsx`、`app/detail.tsx`、`app/play.tsx`、`docs/JOJO-MODIFICATIONS.md`

### 8. v4 第二輪：TVBox 操作慣例對照表與第一輪複核

> 依 JOJO 追加指示，以 **TVBox 經典 TV 操作介面**為主要參考對象（Netflix TV / YouTube TV / Bilibili TV / Disney+ TV 僅作輔助）。**未抓取、未嵌入、未引入 TVBoxx 倉庫的任何解析源、直播源或內容源**；僅對齊介面與遙控器操作慣例。

| 項目 | TVBox 慣例（主參考） | OrionTV 現況（第二輪審查） | 改了什麼 |
| --- | --- | --- | --- |
| **首頁／分類導覽** | 頂部或左側分類欄 + 右/下方海報牆網格；分類間左右/上下移動、切換即刷新海報牆；焦點回到 active 分類/子分類 | 已有 `TvTopNav`（五項明確非循環左右鏈）+ 左側垂直主分類欄 + 子分類 chips + 6 欄海報牆；但從分類欄按右鍵原本一律跳回 `firstTagHandle` 而非目前 active 子分類 | 修正 `app/index.tsx` 分類欄 `nextFocusRight` 為 `activeTagHandle ?? firstTagHandle`；保留 `TvTopNav` 明確 `nextFocus*` 接縫與 `flexShrink: 0` |
| **海報牆** | 網格上下左右移動直覺、捲動跟隨、焦點放大 + 高對比邊框、片名與評分清楚；列首/列尾不跳格迷路 | 已有 `scale 1.06`（符合 1.05–1.1 慣例）、3px 亮框 + 陰影、兩行片名與「年份 · ★ 評分 · 類型」、左對齊尾列與首列/首欄 `nextFocus*`；但**列尾（含不滿列尾卡）缺少 `nextFocusRight` 邊界鎖定**，且 `VideoCard.tv.tsx` unmount 未 stop 動畫 | `components/CustomScrollView.tsx` 補列尾最後一張卡 `nextFocusRight` 鎖定自身 handle，避免誤跳右上角登出鈕；`app/index.tsx` / `app/search.tsx` / `app/favorites.tsx` 傳遞 `nextFocusRight`；`components/VideoCard.tv.tsx` 補動畫 cleanup |
| **詳情頁** | 左海報右資訊（片名/簡介）、播放/選集按鈕列、選集格狀列表（目前/上次集數標記）、換源列表；初始焦點在播放或上次觀看集數 | 已有左海報右資訊 + 立即播放/收藏 + 播放源 + 選集格狀與返回鈕連通；但**未讀取續播紀錄**（主按鈕永遠播第 1 集、選集未標記上次觀看集數），且缺少 `AppErrorBoundary` | `app/detail.tsx` 接入 `PlayRecordManager.get`：有紀錄時主按鈕顯示「續播第 X 集」並帶 `position` 續播，選集列表以 `isSelected` +「上次」標記該集；外層包覆 `AppErrorBoundary` |
| **播放頁控制列** | 全屏畫面、OK 喚出控制列（不誤暫停）、左右快退快進、上下切換控制項/入口；控制列透明漸層不遮全屏；返回先關列表/控制列再退出 | **第一輪遺漏/反直覺**：(1) 控制列隱藏時按 OK 會直接 `togglePlayPause()` 誤暫停；(2) `resolvePlayBackAction` 在 `showControls` 時仍直接退出；(3) 上下控制條帶為純色半透明而非漸層；(4) 標題未顯式標示「第 X / Y 集」 | `hooks/useTVRemoteHandler.ts` 改為控制列隱藏時按 OK 先喚出控制列不誤暫停（實體 `playPause` 鍵仍直接切換）；`utils/playbackWatchdog.ts` 恢復「彈窗 > 播放中控制列 > 退出」（loading/resolving/error 仍第一次返回直接退出防卡死）；`components/PlayerControls.tsx` 改 `LinearGradient` 漸層條帶並補集數顯示 |
| **播放頁選集／換源／倍速** | 選集與換源以**底部/側邊半透明列表**呈現，不遮全屏畫面 | 原三個 Modal 皆為全屏居中深色遮罩（`rgba(10,12,14,0.78)`），遮蔽大片畫面 | `EpisodeSelectionModal.tsx`（6 欄貼底）、`SpeedSelectionModal.tsx`（7 欄貼底）、`SourceSelectionModal.tsx`（單欄右側抽屜）皆調淡背景為 `rgba(0,0,0,0.32–0.34)` 並貼邊呈現，保留 `return null` 卸載、分組同步與失效標記 |
| **直播** | 上下條列頻道（分組 + 頻道）、上下選台 OK 確認、目前頻道標記、半透明側邊抽屜 | 第一輪已完成單欄垂直 `LiveChannelRow`、左分組欄、播放中綠條與徽章、開啟聚焦目前頻道、`scrollToIndex`；**發現重複 `channel.id` 時 `handleSelectChannel` 會誤跳第一個**，且抽屜偏寬（`0.64`） | `app/live.tsx` `handleSelectChannel` 支援傳入精確 `globalIdx`（比對 URL 防重複 id 誤跳）；左側半透明抽屜寬度微調至 `0.56`（min `500`）、遮罩微調為 `0.36` 露出更多右側畫面；`scrollToIndex` `viewPosition` 微調為 `0.4` |
| **搜尋／收藏／設定** | 條列/網格焦點清楚、輸入框可用、返回路徑一致 | 搜尋框已移除 `TouchableOpacity`、收藏有 silent 刷新與還原、設定頁 `AdFilterSection` 為初始焦點且 `RemoteInputSection` 已無雙重切換；搜尋頁缺少 `AppErrorBoundary` | `app/search.tsx` 補上 `AppErrorBoundary` 包覆（與首頁/直播/播放/詳情一致）；確認搜尋/收藏/設定焦點鏈與返回路徑一致 |
| **全域規範與第一輪複核** | 所有可聚焦項肉眼可辨、`Pressable` 函式 `style`、無焦點陷阱、錯誤邊界完整 | 複核第一輪全部通過：`TvTopNav` 五項可達可 OK、播放 `selectCurrentEpisode` 穩定 + `Video` 全屏不被遮 + loading 首幀後卸載、`LivePlayer` 同病已修、`VideoLoadingAnimation` unmount `composite.stop()`、`AppErrorBoundary` 涵蓋全域與關鍵頁 | 僅修正上述反直覺處與小缺陷，未大改版面結構、未動 `android/` 與簽名、未 commit / 未建置 APK |

- **API 資料限制備註**：目前 `SearchResult` 介面不含 `actor` / `director` 欄位（僅 `VideoDetail` 有），故詳情頁維持顯示現有片名、年份、類型、分類、解析度、來源與簡介，不硬編造欄位。
- **第二輪驗收數字**：
  - **Jest**：`20 passed / 1 failed (21 suites), 153 passed / 1 failed (154 total)`（唯一失敗為上游既有快照 `components/__tests__/ThemedText-test.tsx`）。
  - **ESLint（本輪改動 15 檔）**：`0 errors`（2 warnings 為既有 `v4FocusAndStability.test.ts` `import/first`）。
  - **`tsc --noEmit`**：`34 errors`，`0` 新增（33 於 `DeviceUtils.test.ts`、1 於 `ResponsiveStyles.test.ts`）。


## v6（2026-12-21）手機版 iOS 風格
- JOJO 確認 v5 TV 真機首頁/焦點/播放正常，但手機介面醜，要求 iOS 風格。agy 寫 code、Muse 監督驗收建置。
- 新增 constants/IOSTheme.ts（iOS 深色 token：#000/#1C1C1E/#2C2C2E、系統藍 #0A84FF、hairline separator、Large Title 字級、computeMobileGridLayout 直向3欄/橫向4-5欄、2:3 海報、移除 0.85 係數）。
- 手機（deviceType==='mobile' 分流，TV/tablet 不動）：底部 Tab Bar 五項（首頁/直播/收藏/搜尋/設定，移除直播過濾，半透明+hairline、選中藍字無色塊）、Large Title Header（藍色 ChevronLeft 返回）、首頁 pill 分類 chips+3欄海報牆、VideoCard.mobile 圓角12+半透明評分 pill+藍進度條、搜尋 pill 列+歷史 chips、收藏空狀態、詳情藍色 pill 播放鈕+grouped 播放源+選集 chips、設定 grouped list、直播 grouped 頻道列（列高≥56、選中淡藍底+Check）。
- 未動：play.tsx、LivePlayer、PlayerControls、stores、services、useTVRemoteHandler、VideoCard.tv、TabletSidebarNavigator（mtime 驗證）。無 inline ref、Pressable 皆函式 style。廣告過濾/自動更新維持關閉。
- versionCode 6、設定頁顯示 v6。Jest 115/116（唯一失敗既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors。APK 66,231,732 bytes、com.oriontv、同 v5 簽名（SHA-256 fac61745…），已上傳 gdrive「TV APK」JOJO-TV-v6.apk + download/ Tailscale 8096。待 JOJO 手機介面 + TV 迴歸真機實測。

## v7（2026-12-21）手機裝置判定修復、首頁防重疊與手機直播全螢幕＋左側抽屜
- **JOJO 實測問題**：手機轉橫向時誤跳成平板側欄；首頁捲動時海報蓋住 Header；手機直播「不能全螢幕觀看，上面空間太大，左邊不能選台」。
- **第一段（已完成並保留）**：
  - `utils/DeviceUtils.ts`：`resolveDeviceType` 改以 `Platform.isTV` 優先判 `tv`，非 TV 一律依最短邊判 `tablet`（`>= 600dp`）／`mobile`（`< 600dp`），手機橫向維持 `mobile`。
  - `components/CustomScrollView.tsx`：新增 `clipOverflow?: boolean`（手機端裁切捲動內容避免蓋住 Header，TV 維持 `false` 不裁切焦點放大與光暈）；`components/navigation/ResponsiveHeader.tsx` 手機 Header 改實底與 `zIndex`/`elevation`。
- **第二段（本次實作）**：
  - `components/navigation/ResponsiveNavigation.tsx`、`components/navigation/MobileTabContainer.tsx`：新增可選 `hideTabBar?: boolean`，以 `display: "none"` 僅隱藏底部 Tab Bar，維持 `container`/`content` 樹結構穩定不觸發子頁面 remount（tablet/TV 不受影響）。
  - `components/navigation/ResponsiveHeader.tsx`：新增可選 `hidden?: boolean`，手機分支以 `display: "none"` 隱藏容器並同步傳遞 `StatusBar hidden={hidden}`，維持兄弟節點位置穩定。
  - `app/live.tsx`（僅 `deviceType === "mobile"` 分支）：
    - **全螢幕模式**：橫向（`isPortrait === false`）自動全螢幕，隱藏 `ResponsiveHeader`、底部 Tab Bar、下方頻道列與 `StatusBar`；直向維持 16:9 播放區＋下方頻道列，播放區右下角新增 `Maximize` 按鈕（觸控目標 `>= 44×44`）進入手動全螢幕（控制列顯示 `Minimize` 退出）；進入橫向時清除手動旗標，確保轉回直向必定自動退出全螢幕。
    - **樹結構穩定防 remount**：`ResponsiveNavigation`、`ResponsiveHeader`、`playerCard`、`LivePlayer`、`lowerSection` 皆維持固定 JSX 位置，僅透過 style 與 `display: "none"` 切換，避免切換全螢幕／旋轉時 `LivePlayer` remount 導致串流重載。
    - **覆蓋控制列**：點播放畫面切換顯示／隱藏，顯示後 3 秒自動隱藏（左側抽屜開啟時暫停自動隱藏）；含左側返回（`ChevronLeft`，`router.back()`／無歷史則 `router.replace("/")`）、目前頻道名、右側「頻道」鈕（`List`＋文字）與手動全螢幕退出鈕（`Minimize`，僅直向手動全螢幕顯示）；考量 `safe area insets`。
    - **左側頻道抽屜**：以條件掛載 `Modal`（`transparent`、`statusBarTranslucent`、`supportedOrientations={["portrait", "landscape"]}`，關閉即卸載）實作；寬度 `min(340, 螢幕寬 80%)`，iOS 深色半透明底，右側半透明 backdrop 點按關閉；頂部沿用分類 pill chips（`channelGroups`/`selectedGroup`/`handleSelectGroup`），下方上下條列頻道清單（沿用 `groupChannels`/`channelIndexMap`/`handleSelectChannel(item, globalIdx)`，列高 `>= 52`，選中淡藍底＋`Check`＋藍字，點擊換台並自動關閉）；開啟時捲至目前播放頻道附近並具 `onScrollToIndexFailed` 兜底。
    - 所有新增按鈕使用 `TouchableOpacity`，遮罩點擊層使用函式 style `Pressable`；無 inline ref callback。
- **版本 bump v7**：
  - `android/app/build.gradle`：`versionCode 6` → `7`（`android/` 僅改此處，保留 `com.oriontv` 與簽名）。
  - 設定頁版本字樣全部更新為 `JOJO TV 改版 v7（基於 1.3.14）`：`app/settings.tsx`（2 處）、`components/settings/UpdateSection.tsx`（2 處），並同步更新 `stores/__tests__/v4FocusAndStability.test.ts` 與 `stores/__tests__/v5RefStabilityAndRename.test.ts` 對應斷言；UI（`app/`、`components/`）無殘留 `v6`。
- **未動檔案**：`components/LivePlayer.tsx`、`app/play.tsx`、`app/live.tsx` TV 分支與 tablet 分支、`stores/`（非測試檔）、`services/`、`hooks/useTVRemoteHandler.ts`。廣告過濾與自動更新維持關閉。
- **驗收結果（實跑）**：
  - **Jest（`npx jest --ci --runInBand`）**：`23 passed / 1 failed (24 suites), 171 passed / 1 failed (172 tests)`（唯一失敗為上游既有快照 `components/__tests__/ThemedText-test.tsx`）。
  - **TypeScript（`npx tsc --noEmit`）**：`34 errors`，`0` 新增（33 於 `utils/__tests__/DeviceUtils.test.ts`、1 於 `utils/__tests__/ResponsiveStyles.test.ts`）。
  - **ESLint（改動檔）**：`0 errors`（`ResponsiveNavigation.tsx` 2 warnings、`v4FocusAndStability.test.ts` 2 warnings，皆為既有警告）。
  - **靜態檢查**：UI 無殘留 `v6`、改動檔無 inline ref callback、`app/live.tsx` 所有 `Pressable` 皆函式 style。
- **APK 資訊**：Gradle assembleRelease BUILD SUCCESSFUL（4m52s，armeabi-v7a+arm64-v8a）；JOJO-TV-v7.apk 66,236,240 bytes、com.oriontv、versionCode 7、versionName 1.3.14、簽名與 v6 相同（SHA-256 fac61745…）可覆蓋安裝；已上傳 gdrive「TV APK」資料夾（rclone 遠端清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v7.apk（HEAD 200）。監督者親自複跑 Jest 171/172（唯一既有 ThemedText 快照失敗）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors。
- **待真機實測項**：
  1. 手機橫向轉動時維持 mobile 佈局並自動進入全螢幕（無平板側欄、無大塊 Header、無底部 Tab、StatusBar 隱藏）。
  2. 手機直向點播放區右下角 `Maximize` 進入手動全螢幕，點 `Minimize` 返回直向版面；直向→橫向→直向旋轉切換不卡在全螢幕，且串流不斷線重載（無 remount）。
  3. 全螢幕點畫面顯示/隱藏控制列、3 秒自動隱藏、抽屜開啟時不自動隱藏；瀏海機橫向左右 safe area 無遮擋；返回鈕可離開直播頁。
  4. 左側頻道抽屜開啟時是否捲到目前播放頻道附近、分類切換與點選換台後自動關閉是否流暢、直向頻道列點選是否維持正常。
  5. Android TV 機上盒迴歸：首頁/焦點鏈/播放 watchdog/返回還原/直播上下條列換台皆無異常。

## v8（2026-12-21）TV 首頁防重疊、提前預載與焦點保留
- **JOJO TV box 實測 v7 問題**：首頁往下瀏覽上方導覽/分類與海報重疊；瀏覽下面 loading 很久，希望提前預載；瀏覽到下面焦點跳到左面標籤或回最頂端。JOJO 明確同意照原計畫繼續處理/測試/建置。
- **A 防重疊**：首頁/收藏/搜尋海報牆 `clipOverflow={true}`（TV/平板/手機皆裁切捲動視口）；CustomScrollView 內層 slot 僅手機 hidden，TV/平板維持 visible 避免焦點 scale 1.06 被單格裁切；TvTopNav 實底+elevation 12；sidebar/tagBarWrapper 實底+zIndex/elevation；mainColumn/gridWrapper/body overflow hidden；TV gridPaddingTop +4 補焦點放大空間。
- **B 預載**：每頁維持 20（LunaTV API 需登入無法量測回應時間，不放大 pageSize）；初載成功或快取不足時背景循序 silent 預載至 60 筆（約 3 頁，上限 5 次嘗試），不顯示 spinner、不設 error；loadMoreThreshold TV >=960px（至少提前 2 列）、mobile/tablet 700px；append 後距底部仍近主動再觸發；海報 Image.prefetch 每批上限 20。homeStore 新增請求世代 token 防切分類串頁、silent 也受 in-flight guard、append 以 source+id+year 去重、pageStart 依原始回傳筆數推進、hasMore 改回傳>=20、快取上限 60 並存 pageStart、append/預載錯誤保留列表不卸載焦點。純函式 utils/homePagination.ts + 單元測試。
- **C 焦點保留**：hasTVPreferredFocus 單次武裝（任一卡聚焦後解除，restoreKey/focusRestoreSignal 變化重新武裝）；attemptRestoreFocus 移除 fallback 聚焦第一張；TV 最後一列 nextFocusDown 鎖定自身（loading 中/已到底按「下」不逃去側欄/頂部，append 後自動解鎖/接管）；footer 固定高度 76 不跳動；keyExtractor 改 source+id+year 防同名碰撞。
- **未動**：play.tsx、LivePlayer、useTVRemoteHandler、VideoCard.tv（mtime 驗證）、直播、廣告過濾預設關、自動更新關、手機 iOS 版面。無 inline ref；改動檔 Pressable 函式 style（tablet header 既有靜態 style 非本次範圍）。
- **版本 bump v8**：versionCode 8、設定頁「JOJO TV 改版 v8（基於 1.3.14）」，UI 無 v7 殘留。
- **驗收（監督者親自複跑）**：Jest 187/188（唯一失敗既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 6m34s（armeabi-v7a+arm64-v8a）。APK JOJO-TV-v8.apk 66,238,309 bytes、com.oriontv、versionCode 8、versionName 1.3.14、簽名 SHA-256 與 v7 相同（fac61745…）可覆蓋安裝；已上傳 gdrive「TV APK」（rclone 遠端清單確認大小）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v8.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v7-backup.patch（改前）與 jojo-tv-v8.patch。
- **待真機實測**：TV 首頁/收藏/搜尋捲動不重疊且焦點框不被裁；連續往下瀏覽預載體感不卡 loading；底列按「下」鎖定與 append 後解鎖；返回還原焦點/捲動；手機迴歸（首頁捲動、直播全螢幕選台）；TV 播放/直播選台迴歸。

## v9（2026-12-21）TV 首頁手動 Windowing、Memo 與穩定 Props（解決越滑越卡）
- **JOJO TV box 實測 v8 問題**：v8 三項修復有效，但首頁「越往下滑越多，速度越慢越卡」。
- **卡頓根因**：
  1. `components/CustomScrollView.tsx` 原以 `rows.map` 一次掛載全部已載入項目（無虛擬化）；v8 預載 60 筆＋append 持續累積，滑到 200/400 筆即同時掛載 200/400 張含 `Animated.View` / `Pressable` / `Image` / 多個 `Text` 的卡片，native view 與圖片解碼記憶體線性成長。
  2. `VideoCard` / `VideoCard.tv` / `VideoCard.mobile` 皆無 `React.memo`；`CustomScrollView` 每次 render 新建 `onItemFocus` / `onPressBeforeNavigate` inline closure 與 `StyleSheet.create`；`app/index.tsx` / `app/favorites.tsx` / `app/search.tsx` 的 `renderItem` 未包 `useCallback`。任何 state 變化（`itemHandles` flush、`preferredFocus` disarm、append）都觸發全列表重繪。
  3. `handleScroll` 每個 scroll event（`scrollEventThrottle={16}`）都呼叫 `setShowScrollToTop(y > 200)`。
  4. 海報 `<Image>` 未設 `resizeMethod`、`fadeDuration` 為預設淡入動畫（未發明不存在的 image-proxy 縮圖參數）。
- **Windowing 設計與渲染上限（僅 `deviceType === "tv" || "tablet"`；mobile 維持全 render 僅吃 memo 紅利）**：
  - 新增純函式 `utils/listWindowing.ts`（無 RN 依賴）：`computeRenderWindow`、`clampRenderWindow`、`INITIAL_FALLBACK_ROWS = 12`。涵蓋可視列 ± `overscanRows`，clamp 在 `[0, totalRows]`，若提供 `focusedRow` 必包含於 `[startRow, endRow)`，異常參數回安全值。
  - `CustomScrollView.tsx` 透過視窗第一列 `onLayout` 量測 `rowPitch = rowHeight + rowGap`（變化 `> 1px` 才更新 ref+state）；量測前預設 render 前 12 列（若還原目標超出第 12 列，直接聚焦於目標 ± overscan 列）。
  - `WINDOW_OVERSCAN_ROWS = 3`：TV 6 欄正常捲動時（可視約 3 列 + 上下各 3 列 ≈ 9 列）約同時掛載 **54 張卡**；焦點接近視窗邊緣（距 `startRow` 或 `endRow` ≤ 2 列）時擴展至 `focusedRow ± (overscan + visibleRows)`（可視 3 列時最寬 13 列 ≈ **78 張卡**，≤ 約 90 張上限，與總筆數脫鉤）。
  - 視窗上下方放置等高 spacer（`startRow * rowPitch` 與 `(totalRows - endRow) * rowPitch`），保留固定高度 76 的 footer，總捲動高度與全 render 一致。
  - **焦點與還原保護**：
    - `onItemFocus` 追蹤 `focusedRowRef` / `focusedKeyRef`；邊緣擴展保證方向鍵下一列永遠已掛載。
    - `restoreKey` / `focusRestoreSignal` 還原視窗必涵蓋 `savedState.focusedKey` 所在列（或 `scrollOffset` 對應列）；`attemptRestoreFocus` 若目標未掛載先擴展視窗並於下一個 render 重試（上限 5 次），維持 v8 不 fallback 聚焦第一張。
    - `scrollToTop` 先重置視窗回頂部再捲動並聚焦第一張。
    - `restoreKey` 切換或資料變小時 reset/clamp 視窗防空白與越界；由 0 筆轉為有資料（切分類初載完）會依 savedState 或頂部重算視窗；append（`prevTotalRows > 0` 且變大）不跳動 `startRow`、不動焦點，僅在焦點列位於舊底列邊緣（≤ 2 列）時向後延伸 `endRow`，讓 append 後按「下」可順暢進入新列。
    - 視窗移動時 prune 距視窗超過 `2 * overscanRows` 列的 `registerRefCacheRef` / `onItemFocusCacheRef` / `onPressBeforeNavigateCacheRef` / `itemMetaRef`（保護當前焦點、待還原目標、首末項與視窗內邊界鎖定項）。
  - **v8 TV 焦點全部保留**：底列 `nextFocusDown` 鎖定自身、append 保留焦點與自動解鎖、返回還原捲動/焦點、首列 `nextFocusUp`、首欄 `nextFocusLeft`、列尾 `nextFocusRight` 鎖定。
  - 新增 `utils/__tests__/listWindowing.test.ts` 覆蓋頂/中/底、焦點於可視區外（上/下）、`totalRows` 小於視窗、異常參數、append 不亂跳與 clamp。
- **Memo 與穩定 Props**：
  - `components/CustomScrollView.tsx`：`onItemFocus` / `onPressBeforeNavigate` 改 per-`itemKey` 快取穩定 callback；`dynamicStyles` 移至 early return 前並以 `useMemo` 包裝；`handleScroll` 加 `showScrollToTopRef` guard。
  - `components/VideoCard.tsx`、`components/VideoCard.tv.tsx`、`components/VideoCard.mobile.tsx`：外層包 `React.memo(forwardRef(...))`；TV 與 mobile 海報 `<Image>` 加 `resizeMethod="resize"` 與 `fadeDuration={0}`。`VideoCard.tv.tsx` 僅做 memo 包裝與這兩個 Image props，其餘邏輯未動。
  - `app/index.tsx`、`app/favorites.tsx`、`app/search.tsx`：`renderContentItem` / `renderItem` 改 `useCallback`（確認傳入 `VideoCard` 的 props 皆為 primitive 或穩定參照：`api` 模組單例、`fetchInitialData` Zustand action、per-key 快取 callback）。
- **版本 bump v9**：`android/app/build.gradle` `versionCode 8` → `9`；設定頁版本字樣全部更新為 `JOJO TV 改版 v9（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx` 及 `v4FocusAndStability.test.ts`、`v5RefStabilityAndRename.test.ts` 同步），UI 無 `v8` 殘留。
- **未動清單**：`app/play.tsx`、`components/LivePlayer.tsx`、`hooks/useTVRemoteHandler.ts`、直播頁、廣告過濾（預設關）、自動更新（關）、v8 預載 60 筆策略；未引入新套件（未改用 FlatList/FlashList）；無 inline ref callback；Pressable 維持函式 style。
- **APK 資訊**：監督者親自複跑 Jest 200/201（唯一失敗既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 6m31s（armeabi-v7a+arm64-v8a）。APK JOJO-TV-v9.apk 66,244,422 bytes、com.oriontv、versionCode 9、versionName 1.3.14、簽名 SHA-256 與 v8 相同（fac61745…）可覆蓋安裝；已上傳 gdrive「TV APK」（rclone 遠端清單確認大小）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v9.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v8-backup.patch（改前）與 jojo-tv-v9.patch。
- **待真機實測項**：
  1. TV 首頁滑到 200/400 筆以上時流暢度與記憶體表現（無明顯卡頓與越滑越慢）。
  2. TV 方向鍵連續按「下」穿透視窗邊界、快速長按「下/上」不掉焦點、不跳去側欄/頂部。
  3. 底列 `nextFocusDown` 鎖定、背景 append 完成後按「下」能順暢進入新列、列尾 `nextFocusRight` / 首列 `nextFocusUp` / 首欄 `nextFocusLeft` 無迴歸。
  4. 從第 200+ 筆進入詳情/播放再返回，是否正確擴展視窗並精確還原捲動位置與焦點卡片。
  5. 切換分類/子分類（含快取分類與空載入中分類）不出現空白或僅剩 1 列。
  6. `resizeMethod="resize"` + `fadeDuration={0}` 在實機 TV 海報清晰度與捲動載入體感。
  7. 手機版（全 render + memo）與平板版（windowing + 回到頂部按鈕重置視窗）迴歸測試。

## v10（2026-12-22）分類空白修復：類型 tag 改走 recommends、空狀態可見
- **JOJO 手機實測 v9 問題**：首頁「電影·科幻」整片空白、無 loading/錯誤/空提示；「有些分類裡面都沒內容」。
- **全分類 API 盤點（arm 本機直連 moontv-core:3002，App 相同登入授權，pageSize=20）**：`GET /api/douban?type=&tag=` 共 26 組——正常 20 筆：tv 热门/国产剧/美剧/英剧/韩剧/日剧/港剧/日本动画/综艺、movie 热门/最新/经典/豆瓣高分/冷门佳片/华语/欧美/韩国/日本，movie top250 回 25 筆；**0 筆（http 200 空 list）**：movie 动作/喜剧/爱情/科幻/悬疑/恐怖、tv 动画。LunaTV `/api/douban` 轉發豆瓣 `movie.douban.com/j/search_subjects`，該上游不支援類型 tag（直連豆瓣實測同樣 0 筆）；`/api/douban/categories` 類型 type 亦 0 筆。
- **修法**：`services/api.ts` 新增 `shouldUseDoubanRecommends`，上述 7 組改打 LunaTV `GET /api/douban/recommends?kind=&limit=&start=&category=<中文類型>&format=<tv 动画=电视剧>&region=&year=&platform=&sort=&label=`（實測 movie 六類型各 19 筆、tv 动画 20 筆、start=19/38/100 分頁正常）；`DoubanResponse.hasMore` 於 recommends 路徑以 `list.length>=15` 判定（19 筆不誤判到底），homeStore 優先採用。空結果不寫入 5 分鐘快取、空快取視為無快取重抓。
- **空白畫面第二根因**：`app/index.tsx` fadeAnim 於 loading 時歸零、僅 contentData>0 才淡入，空結果時 emptyMessage 被 opacity 0 遮住。改為 !loading 即淡入；空結果明確顯示「此分類暫無內容」＋重試（手機 retryPill、TV StyledButton 焦點可達並接 nextFocusUp/Left）；container 過渡態（有 tags 無 tag）顯示 spinner 不閃空狀態。
- **載入速度量測（同盤點）**：分類 API 本機直連 TTFB 多數 0.35–0.51s（首打 热门剧集 1.28s）、回應僅約 3KB，TTFB≈總時間＝時間花在 LunaTV 轉發豆瓣上游等待，非傳輸；recommends 路徑 0.38–1.40s。海報經 LunaTV image-proxy 本機 0.02–0.05s/張（約 17–33KB，偶見 2.07s 上游慢）；豆瓣圖床直連回 418（防盜鏈，App 走 proxy 正確）。公網路徑 <your-lunatv-domain> 首頁 TTFB 0.16s（arm 上量測，API 需登入未量公網全程）。結論：loading 慢主要是豆瓣上游回應時間＋海報逐張載入，非 TV box RAM（v9 虛擬化已解渲染累積）。
- **版本 bump v10**：versionCode 10、設定頁「JOJO TV 改版 v10（基於 1.3.14）」，UI 無 v9 殘留。新增 `services/__tests__/apiDouban.test.ts`、擴充 homeStore 測試（路由/hasMore/空不快取）。
- **未動**：play.tsx、LivePlayer、useTVRemoteHandler、直播、廣告過濾（預設關）、自動更新（關）；v8 預載/焦點、v9 windowing/memo 保留。
- **APK 資訊**：監督者親自複跑 Jest 208/209（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 4m42s。APK JOJO-TV-v10.apk 66,245,009 bytes、com.oriontv、versionCode 10、versionName 1.3.14、簽名 SHA-256 與 v9 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 遠端清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v10.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v9-backup.patch（+untracked tar，改前）與 jojo-tv-v10.patch。待 JOJO 真機驗證：手機/TV 電影六類型與電視劇動畫有內容、空分類空狀態與重試、焦點/捲動迴歸。


## v11（2026-12-22）分類擴充：電影 45／電視劇 35、地區 recommends 映射與 chips 全掛載
- **JOJO 問題**：反映「只有這幾個分類嗎？沒有災難等其他分類了嘛？還有電視劇沒有美劇其他分類選擇嗎」。補充說明：**美劇本來就在電視劇第 2 個 chip**（本次維持第 2 個位置不變，並額外補齊台劇/泰劇/印度劇/德劇/法劇/西班牙劇/俄劇/義大利劇與各類型分類）。
- **LunaTV API 實測摘要（監督者於 arm 本機直連，pageSize/limit=20，含第二頁）**：
  - 電影類型 `recommends category` 全部有內容（19–20 筆、第二頁 16–20 筆）：灾难、战争、犯罪、剧情、冒险、奇幻、动画、纪录片、家庭、历史、武侠、西部、歌舞、传记、运动、黑色电影、儿童、短片、情色、惊悚、推理、青春、励志、古装、都市、农村、谍战、警匪、黑帮、怪兽、末日、治愈、文艺、同性、音乐；`喜剧片` 0 筆。
  - 電視劇類型 `recommends category+format=电视剧` 全部 20 筆、第二頁 20 筆：剧情、喜剧、爱情、悬疑、犯罪、科幻、奇幻、恐怖、历史、战争、家庭、动画、纪录片、武侠、古装、都市、谍战、惊悚、冒险、灾难、青春、励志、儿童（儿童首筆為非兒童內容，疑似泛用清單，不加入）。
  - 電視劇地區原 `/api/douban` tag 路徑新地區 0 筆（台剧/泰剧/印度剧/德剧實測 0）；改走 `recommends region+format=电视剧` 有內容 20 筆／第二頁 20 筆：美国、英国、韩国、日本、中国香港、中国台湾（首筆想见你）、泰国、印度、德国、法国、俄罗斯、西班牙、意大利、澳大利亚、加拿大 等。
  - 電影地區 `recommends region` 有內容：美国、英国、韩国、日本、中国香港、中国台湾、泰国、印度、法国、德国、意大利、西班牙、俄罗斯、澳大利亚、加拿大（20 筆、第二頁 20 筆）。
- **加入清單（`stores/homeStore.ts` `initialCategories`，僅改清單未動預載/快取）**：
  - 電視劇（35）：国产剧、美剧、英剧、韩剧、日剧、港剧、台剧、泰剧、印度剧、德剧、法剧、西班牙剧、俄剧、意大利剧、日本动画、动画、剧情、喜剧、爱情、悬疑、犯罪、科幻、奇幻、恐怖、惊悚、历史、战争、家庭、武侠、古装、冒险、灾难、青春、励志、纪录片。
  - 電影（45）：热门、最新、经典、豆瓣高分、冷门佳片、华语、欧美、韩国、日本、香港、台湾、泰国、印度、法国、剧情、动作、喜剧、爱情、科幻、悬疑、惊悚、恐怖、犯罪、战争、灾难、冒险、奇幻、动画、家庭、历史、武侠、古装、纪录片、传记、音乐、歌舞、西部、运动、儿童、青春、励志、推理、黑色电影、短片、同性。
- **未加入清單與原因**：
  - `情色`：雖有資料但保守不加入。
  - `都市`、`农村`、`谍战`、`警匪`、`黑帮`、`怪兽`、`末日`、`治愈`、`文艺`：與既有類型高度重疊，不加入以維持選單精簡。
  - 電視劇 `儿童`：首筆為非兒童內容，疑似泛用清單，不加入（電影 `儿童` 維持加入）。
  - `喜剧片`：API 實測 0 筆（已有 `喜剧`），不加入。
- **API 路由與繁體標籤**：
  - `services/api.ts`：`MOVIE_RECOMMENDS_TAGS` 擴充為電影全部 31 個類型 tag；`TV_RECOMMENDS_TAGS` 擴充為電視劇全部 20 個類型 tag（`tv` `动作` 維持原 `/api/douban` tag 路徑）；新增 `TV_REGION_TAGS`（8 組）與 `MOVIE_REGION_TAGS`（5 組）走 `recommends`（`category=` 空、`region=<映射值>` 並 `encodeURIComponent`、`format=tv` 時 `电视剧`／`movie` 時空）；`shouldUseDoubanRecommends` 對地區 tag 亦回 `true`；既有 tag（含 `国产剧`、`美剧`、`华语`、`欧美`、`韩国`、`日本`、`热门` 等）維持 `/api/douban`；`hasMore` `>= 15` 判定與參數順序不變。
  - `app/index.tsx`：`TRADITIONAL_LABELS` 補齊所有新 tag 繁體映射。
- **chips 全掛載與捲動提示（`app/index.tsx` TV／手機／tablet 三處子分類 FlatList）**：
  - 全部子分類 `FlatList` 設定 `initialNumToRender={tags.length}`、`maxToRenderPerBatch={tags.length}`、`windowSize={21}`、`removeClippedSubviews={false}`，確保 TV `tagHandles` 與 `nextFocusRight` 焦點鏈不斷裂（主分類列不變）。
  - 新增 `useEffect` 依 `activeTagKey`／分類切換／返回（`focusRestoreSignal`）將選中 chip 捲入可視區（`viewPosition: 0.5`，含 `try/catch` 與 `onScrollToIndexFailed` 兜底不閃退）。
  - TV 保留 `onFocus` `scrollToIndex`，`onScrollToIndexFailed` 兜底估算由 `index * 84` 改為 `index * 110`。
  - 手機補齊 `mobileTagListRef` 與右緣 `›` 捲動提示（`pointerEvents="none"`、沿用 `IOSTheme` 半透明深色圓形底色票），僅在內容寬 > 容器寬且未捲到底時顯示，以 ref + prev guard 避免捲動每幀 `setState`。
  - tablet 補齊 `tabletTagListRef`、全掛載與選中捲入。
- **版本與測試**：
  - `android/app/build.gradle`：`versionCode 10` → `11`（僅改此一處）。
  - 設定頁版本字樣全改 `JOJO TV 改版 v11（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx` 及 `v4FocusAndStability.test.ts`、`v5RefStabilityAndRename.test.ts` 同步），UI 無 `v10` 殘留。
  - 擴充 `services/__tests__/apiDouban.test.ts`（新電影/電視劇類型、13 組地區映射 URL、既有 tag 含 `tv 动作`/`tv 美剧`/`movie 华语` 維持原路徑）；`stores/__tests__/homeStore.test.ts` 新增分類清單測試（電視劇 35、電影 45、無重複、含 `灾难` 與第 2 位 `美剧`、不含排除 tag）。
- **不可動範圍**：未修改 `app/play.tsx`、`components/LivePlayer.tsx`、`app/live.tsx`、`hooks/useTVRemoteHandler.ts`、`components/CustomScrollView.tsx`、`stores/homeStore.ts` 預載/快取邏輯；廣告過濾預設關閉與自動更新關閉維持不變；無新增 inline ref、無 commit、未建置 APK、未上傳。
- **驗收實跑結果**：
  - **Jest（`npx jest --ci --runInBand`）**：`26 passed / 1 failed (27 suites), 210 passed / 1 failed (211 tests)`（唯一失敗為既有 `components/__tests__/ThemedText-test.tsx` 快照 `#11181C` vs `#ECEDEE`）。
  - **TypeScript（`npx tsc --noEmit`）**：`34 errors`，`0` 新增（33 於 `utils/__tests__/DeviceUtils.test.ts`、1 於 `utils/__tests__/ResponsiveStyles.test.ts`）。
  - **ESLint（本次改動 9 檔）**：`0 errors`（6 warnings，皆為測試檔既有 `import/first`）。
  - **靜態檢查**：UI／設定檔無 `v10` 殘留、改動檔無 inline ref callback。
- **APK 資訊**：監督者親自複跑 Jest 210/211（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 4m26s。APK JOJO-TV-v11.apk 66,246,886 bytes、com.oriontv、versionCode 11、versionName 1.3.14、簽名 SHA-256 與 v10 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 遠端清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v11.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v10-backup.patch（+untracked tar，改前）與 jojo-tv-v11.patch。
- **待真機驗證項**：
  1. TV 遙控器於「電視劇（35 項）」與「電影（45 項）」橫向子分類 chips 連續向右移至最後一顆（`纪录片`/`同性`）無焦點斷鏈、捲動順暢且選中 chip 正確置中。
  2. TV 切換主分類或從詳情頁返回時，已選中子分類 chip 是否捲入可視區且焦點還原正常。
  3. 手機版子分類列右緣 `›` 捲動提示於可橫滑時顯示、滑到底自動隱藏、不擋觸控。
  4. 抽查新分類實際內容：電影 `灾难`/`剧情`/`动画`/`纪录片`/`同性`/`香港`/`台湾`、電視劇 `美剧`/`台剧`/`泰剧`/`灾难`/`纪录片` 皆有內容且繁體標籤正確；`tv 动作`/`tv 美剧`/`movie 华语` 正常。
  5. TV 首頁預載、虛擬化捲動、播放與直播迴歸正常。

---

## v12（2026-12-22）音量改善：響度正規化（DynamicsProcessing MBC + Limiter / LoudnessEnhancer Fallback）

- **背景診斷**：播放器使用 `expo-av 14`（底層 ExoPlayer），`app/play.tsx` 與 `components/LivePlayer.tsx` 共用；全專案從未設定 `volume`（預設 `1.0`）。實機問題為正片響度偏低、片中插播廣告段響度遠高於正片，單純拉高 `volume` 會導致廣告更震耳且破音削波。`expo-av` 未暴露 `audioSessionId` 給 JS；`AndroidManifest.xml` 已有 `MODIFY_AUDIO_SETTINGS`；`minSdk 23`、`targetSdk 34`。
- **Session 0 選擇理由**：因 `expo-av` 14 未暴露個別播放器之 `audioSessionId`，原生音效改掛載於 `audioSessionId = 0`（global output mix），同時覆蓋點播與直播（且不需改動 `expo-av` 套件）；於離開播放頁／`LivePlayer` unmount 及 RN `invalidate()` / `onCatalystInstanceDestroy()` 時立即 `setEnabled(false)` 並 `release()`，避免殘留影響其他 App 音量。
- **參數對照表（單一真相來源：`services/audioVolume.ts` `AUDIO_VOLUME_PARAMS` ↔ `AudioVolumeModule.kt`）**：

  | 參數 | `standard`（預設） | `strong` | 說明 |
  | --- | --- | --- | --- |
  | `inputGainDb` | `+7.0 dB` | `+11.0 dB` | 整體輸入增益（拉高正片響度） |
  | `mbcThresholdDb` | `-20.0 dB` | `-24.0 dB` | 單頻段壓縮器門檻（壓抑高響度廣告段） |
  | `mbcRatio` | `3.0` | `4.0` | 壓縮比 |
  | `mbcAttackMs` / `mbcReleaseMs` | `5 ms` / `150 ms` | `5 ms` / `150 ms` | 起音／釋放時間 |
  | `mbcKneeWidthDb` | `6.0 dB` | `6.0 dB` | 軟拐點寬度 |
  | `mbcPreGainDb` / `mbcPostGainDb` | `0.0 dB` / `+2.0 dB` | `0.0 dB` / `+2.0 dB` | 壓縮前後增益 |
  | `mbcCutoffHz` | `20000 Hz` | `20000 Hz` | 全頻段覆蓋 |
  | `mbcNoiseGateThresholdDb` / `mbcExpanderRatio` | `-90.0 dB` / `1.0` | `-90.0 dB` / `1.0` | 關閉雜訊門與擴展 |
  | `limiterThresholdDb` / `limiterRatio` | `-1.5 dB` / `10.0` | `-1.5 dB` / `10.0` | 硬限幅防爆音削波（`linkGroup=0`） |
  | `limiterAttackMs` / `limiterReleaseMs` / `limiterPostGainDb` | `1 ms` / `60 ms` / `0 dB` | `1 ms` / `60 ms` / `0 dB` | 快速峰值限制 |
  | `loudnessGainMb`（fallback） | `700 mB` | `1100 mB` | `LoudnessEnhancer(0)` 目標增益 |

- **Fallback 與安全機制**：
  - `SDK >= 28`：優先建立 `DynamicsProcessing(0, 0, config)`（`VARIANT_FAVOR_TIME_RESOLUTION`、`channelCount = 2`、PreEQ 關、MBC 1 band、PostEQ 關、Limiter 開），以 `synchronized` 鎖保證重複 `applyMode` 先 release 舊 effect 再建新 effect 不疊加。
  - `SDK < 28`、`DynamicsProcessing` 拋出例外或 `setEnabled(true) != AudioEffect.SUCCESS`：自動釋放並 fallback 為 `LoudnessEnhancer(0)`（`standard` `700 mB` / `strong` `1100 mB`）。
  - 所有例外皆 catch 並以 Promise resolve 狀態字串（`"dynamics"` / `"loudness"` / `"off"` / `"error:<msg>"`），絕不 crash、絕不阻斷播放。
  - JS 層 `services/audioVolume.ts` 在原生模組不存在（iOS / Web / 測試環境）時 resolve `"unavailable"`；`releaseAudioVolume()` 同樣 guard。
- **設定持久化與 UI**：
  - `services/storage.ts` `AppSettings` 新增 `audioVolumeMode?: AudioVolumeMode`（預設 `"standard"`，無 opt-in 遷移邏輯；缺失或非法值正規化為 `"standard"`）。
  - `stores/settingsStore.ts` 新增 `audioVolumeMode` state、`setAudioVolumeMode` 與 `saveSettings` 持久化。
  - `components/settings/AudioVolumeSection.tsx`：比照 `AdFilterSection` 版面色票，提供手機 segmented control 與 TV 三顆焦點按鈕（`關` / `標準（預設）` / `強`），選中態藍色標示；TV `Pressable` 全數採函式 `style`、`focusable={true}`、`useNodeHandles` 穩定 ref（無 inline ref callback）。已插入 `app/settings.tsx`（手機／TV／tablet 皆含）。
- **套用點**：
  - `app/play.tsx`：mount 套用、`settingsStore.audioVolumeMode` 變更時 re-apply、unmount 時 release（失敗靜默僅 log，未動播放邏輯／watchdog／焦點）。
  - `components/LivePlayer.tsx`：同上，手機／平板／TV 直播共用生效；切台不 unmount 故不 release。
- **版本與測試**：
  - `android/app/build.gradle`：`versionCode 11` → `12`。
  - 設定頁版本字樣全面更新為 `JOJO TV 改版 v12（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx` 及 `v4FocusAndStability.test.ts`、`v5RefStabilityAndRename.test.ts`），UI 無 `v11` 殘留。
  - 新增 `services/__tests__/audioVolume.test.ts`；擴充 `stores/__tests__/settingsStore.test.ts`。
- **APK 資訊（監督者補）**：agy 實作（功能四項+UI 四項）、Gemini Neon 兩輪審查（功能+UI）採納修復後監督者親自複跑 Jest 290/291（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL。APK JOJO-TV-v17.apk 66,301,484 bytes、com.oriontv、versionCode 17、versionName 1.3.14、簽名 SHA-256 與 v16 相同（fac61745…）、Manifest 含 networkSecurityConfig 且兩張 Certum 憑證資源入包；已上傳 gdrive「TV APK」+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v17.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v16-backup.patch（+untracked tar，改前）與 jojo-tv-v17.patch（+untracked tar）。
- **待真機驗證項**：
  1. 正片對話音量是否明顯加大且清晰自然（`standard` 約 +7 dB、`strong` 約 +11 dB 感知）。
  2. 片中插播廣告段是否被有效壓縮限幅、不比正片大聲。
  3. 高動態爆破／音樂片段有無破音、削波或明顯抽吸感（pumping）。
  4. `關` / `標準（預設）` / `強` 三檔切換即時差異與重開 App 持久化是否正確。
  5. 直播播放與上下切台是否穩定無中斷、無音效疊加或失真。
  6. 退出播放頁／直播頁後，其他 App 或系統提示音量是否恢復正常（確認 `release` 無殘留）。
  7. Android TV 遙控器於設定頁「音量增強」三顆按鈕間左右移動、上下接回 `AdFilterSection`／下一區塊焦點是否順暢，選中藍態與焦點外框是否清楚區分。

- **APK 資訊（監督者補）**：Jest 216/217（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 5m19s。APK JOJO-TV-v12.apk 66,254,915 bytes、com.oriontv、versionCode 12、versionName 1.3.14、簽名 SHA-256 與 v11 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v12.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v11-backup.patch 與 jojo-tv-v12.patch。音量檔位點擊即持久化（監督者小修，不依賴儲存按鈕）。


---

## v13（2026-12-22）廣告過濾改善：開關即時持久化、resolve 韌性、Rule 4、狀態提示、來源標示與 +30 秒跳過

- **量子（`source=lzi`）實測證據（監督者 2026-12-22，arm 本機 LunaTV 搜尋＋抓清單）**：
  - 常見 host：`v.cdnlz29.com`、`hd.lz-cdn18.com`、`v.cdnlz7.com`。
  - 可達樣本（狂飆 ep1/ep6、流浪地球2、歌手2024）：master 單 variant → child media；廣告塊固定約 **25.8 秒 / 7 segs**、路徑 `/20261003/84_9109598f/2000k/hls/...`、同集重複出現 **2–3 次**、插在約 `300s` 與 `1980s` 處；正片塊 300–6600 秒、dominant prefix 佔比 `0.98–0.99`。現行 `filterMediaPlaylist`（Rule 1/2）模擬可正確刪除廣告塊（2–3 塊、51.5–77.3 秒），正片完整。
  - 部分量子內容清單直接 **HTTP 404**（庆余年第一/二季、三体、我的阿勒泰 ep1）：fetch 失敗後 fallback 原 URL（播放亦可能失敗或換源）。
  - 結論：規則本身刪得掉量子廣告，JOJO 仍看到廣告屬於 App 執行路徑問題。

- **執行路徑根因與修法**：
  1. **開關未即時持久化（`stores/settingsStore.ts`、`components/settings/AdFilterSection.tsx`）**：原本 `setAdFilterEnabled` 僅更新記憶體 state，必須按「儲存設定」才寫入；比照 v12 `setAudioVolumeMode` 改為點擊即 `SettingsManager.save({ adFilterEnabled, adFilterV3OptIn })`。說明文案同步改為「切換後立即儲存」。**預設仍維持關閉**。
  2. **Resolve 逾時與重試韌性（`services/adFilterService.ts`、`utils/playbackWatchdog.ts`）**：
     - `DEFAULT_RESOLVE_TIMEOUT_MS`：`8000` → **`12000`**；`DEFAULT_SELF_CHECK_TIMEOUT_MS`：`2000` → **`3000`**（仍受總 deadline 約束）。
     - Watchdog 取捨：將 `PLAYBACK_WATCHDOG_TIMEOUT_MS` 由 `10000` 提高至 **`15000`**（高於 resolve 的 12s 硬逾時，避免 `resolve_timeout` 提前取消解析，同時仍維持有界防卡死；resolve 期間 `app/play.tsx` 正常顯示 `<LoadingContainer>`，且 `resolvePlayBackAction` 於 `isResolvingAdFilter === true` 時第一次返回鍵即退出）。
     - `fetchText` 補上 `Accept: application/vnd.apple.mpegurl,*/*`，網路錯誤 / timeout / 5xx 重試 **1 次**；4xx（含 404）**不重試**直接 fallback。
     - `self-check` 失敗在剩餘時間預算內重試 **1 次**再 fallback。
     - `ResolvePlayableUrlResult.reason` 細分並 log：`http_404` / `http_<code>` / `timeout` / `self_check_failed` / `validation_failed` / `unchanged` / `skipped` / `live` / `master` / `error`（新增 `HttpStatusError`）。
  3. **Master 路徑 stats 貫通與 Toast 可見提示（`services/m3u8AdFilter.ts`、`stores/playerStore.ts`、`app/play.tsx`）**：
     - `FilterStats` 新增可選 `removedDuration`；`processPlaylistRecursive` master 路徑彙總所有子清單 `stats`（`origBlocks` / `keptBlocks` / `removedBlocks` / `origSegments` / `keptSegments` / `origDuration` / `keptDuration` / `removedDuration` 及旗標），不再回傳 `undefined`。
     - `playerStore` 新增 `adFilterStatus: { filtered, removedBlocks, reason?, episodeIndex } | null`：僅於廣告過濾開啟且 `_resolveEpisodeUrl` 完成時寫入；換集 / 換源 / fallback / `reset()` 重置為 `null`。
     - `app/play.tsx` 透過既有 `react-native-toast-message` 短暫提示（以 `${detail?.source || source}|${id}|${episodeIndex}` 去重，同源同集只提示一次，TV 與手機皆顯示）：
       - `filtered && removedBlocks > 0` →「`已去廣告 N 段`」
       - `filtered && removedBlocks === 0` 或 `unchanged` / `master` →「`此來源未偵測到廣告段`」
       - fallback →「`此來源無法去廣告`」＋原因簡述（`清單不存在（404）` / `HTTP <code>` / `解析逾時` / `本機清單驗證失敗` / `清單格式驗證失敗` / `直播串流不支援` / `暫時無法處理`）。
  4. **規則補強 Rule 4（`services/m3u8AdFilter.ts`）**：
     - 既有 Rule 1/2/3 不動。新增 Rule 4：同一 playlist 內 `first segment` 完全相同重複出現 `>= 2` 次、且區塊總時長 `<= 60s` 的區塊視為廣告刪除（不依賴 dominant prefix 佔比，強化量子重複廣告偵測）。既有 15% 總時長／刪光安全閥完整保留。
  5. **來源標示與排序優先（`utils/sourceAdFilter.ts`、`components/SourceSelectionModal.tsx`、`stores/detailStore.ts`）**：
     - 來源分級（名稱包含關鍵字、大小寫與繁簡容錯）：
       - **可去廣告**：`量子`、`非凡影视`/`非凡影視`、`iKun`
       - **廣告難去除**：`电影天堂`/`電影天堂`
       - 其餘回傳 `null`（不顯示標籤）。
     - `SourceSelectionModal` 於來源名稱旁顯示小型 badge（`可去廣告` 淡綠 / `廣告難去除` 淡琥珀），TV 焦點結構不變。
     - 優先順序：僅在 `adFilterEnabled === true` 時生效，同時於 `detailStore` 搜尋結果穩定排序與 `getNextAvailableSource` 自動換源兩層將可去廣告來源提前（同級保留解析度優先與原順序；`markSourceAsFailed` 既有失效降權邏輯不動）。
  6. **手動跳過廣告 `+30秒`（`components/PlayerControls.tsx`）**：
     - 新增「`+30秒`」`MediaButton`（呼叫既有 `playerStore.seek(30000)`），微調按鈕列間距與 `minWidth: 68` 避免擠壞既有按鈕列；遙控器既有左右鍵 `±20 秒` 不動。

- **版本與測試**：
  - `android/app/build.gradle`：`versionCode 12` → `13`。
  - 設定頁版本字樣全面更新為 `JOJO TV 改版 v13（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx` 及對應測試斷言），UI 無 `v12` 殘留。
  - 新增/擴充測試：Rule 4 三情境、master stats 彙總、timeout 常數 / 404 不重試 / 5xx 重試 / self-check 重試 / Accept header、`sourceAdFilter` 分級、`setAdFilterEnabled` 即時持久化、`adFilterStatus` 寫入與重置、`detailStore` 來源優先與關閉時原序。
- **APK 資訊（監督者補）**：agy 實作（功能四項+UI 四項）、Gemini Neon 兩輪審查（功能+UI）採納修復後監督者親自複跑 Jest 290/291（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL。APK JOJO-TV-v17.apk 66,301,484 bytes、com.oriontv、versionCode 17、versionName 1.3.14、簽名 SHA-256 與 v16 相同（fac61745…）、Manifest 含 networkSecurityConfig 且兩張 Certum 憑證資源入包；已上傳 gdrive「TV APK」+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v17.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v16-backup.patch（+untracked tar，改前）與 jojo-tv-v17.patch（+untracked tar）。
- **待真機驗證項**：
  1. 量子（`lzi`）來源開啟廣告過濾後，重開 App 確認開關仍為開啟，且播放時廣告段確實消失。
  2. 播放頁 Toast 提示顯示正確（`已去廣告 N 段` / `此來源未偵測到廣告段` / `此來源無法去廣告`＋原因），且同集不重複洗版。
  3. 量子 404 片單 fallback 行為正常不卡死，loading 期間返回鍵可隨時退出。
  4. 換源清單中「可去廣告 / 廣告難去除」小標籤在 TV 與手機版面不擠、焦點正常。
  5. 控制列「`+30秒`」按鈕在 TV 焦點鏈可達、點擊正確快進 30 秒，且不擠壞既有按鈕列。

- **APK 資訊（監督者補）**：Jest 230/231（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 4m25s。APK JOJO-TV-v13.apk 66,256,388 bytes、com.oriontv、versionCode 13、versionName 1.3.14、簽名 SHA-256 與 v12 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v13.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v12-backup.patch 與 jojo-tv-v13.patch。


---

## v14（2026-12-22）播放錯誤換源補強＋音量疊加增強與 Effect 狀態可見

### 診斷結論（監督者查證）
- **ffzy 來源（`vip.ffzy-online2.com`）**：清單與切片同 host，arm 端 TLS1.2/1.3、憑證鏈完整（Certum DV TLS G2 R39 → Certum Trusted Root → Certum Trusted Network CA，效期 2026-02-27~2027-02-27，SAN 正確），5 個 CDN 節點均正常。Android TV 機上盒端 SSL 錯誤研判為舊版系統信任庫缺 Certum 根憑證或握手被擋，App 端無法修系統憑證，改以自動換源處理。
- **死 host**：`p.bvvvvvv7f.com` 已 NXDOMAIN，原錯誤分類未涵蓋 `UnknownHostException` 而落入 `other`。
- **換源缺口**：原自動換源未保留播放位置、`onError` 連發可能重複換源燒掉次數（原 `MAX_AUTO_SOURCE_SWITCHES=3`）、診斷只記 `errorType` 無原始錯誤摘要、失敗提示不夠白話。
- **音量不足**：v12 `DynamicsProcessing` 掛於 session 0（標準 `+7/+2`、強 `+11/+2`），真機回報強檔仍不足；可能因 TV box session 0 effect 未實際啟用或增益被 MBC 壓縮吃掉，且 `applyMode` 回傳狀態原本 JS 完全忽略、無 UI 可見。

### 修法摘要

#### 任務 A：播放錯誤換源補強
1. **純函式錯誤分類（`utils/playbackError.ts`、`hooks/useVideoHandlers.ts`）**：
   - `ssl`：`SSLHandshakeException`、`CertPathValidatorException`、`Trust anchor`、`SSLPeerUnverifiedException`、`CertificateException`、`SSLException`（優先於 `network` 檢查，避免含 `IOException` 的 SSL 錯誤誤判）。
   - `network`：`UnknownHostException`、`HttpDataSourceException`、`SocketTimeoutException`、`ConnectException`、`IOException`、`ERR_NAME_NOT_RESOLVED`、`ERR_CONNECTION`、`ERR_TIMED_OUT`。
   - `other`：其餘。
   - 回傳 `{ type, rawMessage }`（`rawMessage` 截斷 300 字）；`handleVideoError` 新增可選第三參數 `rawMessage?: string`（向後相容）。
2. **診斷補強（`services/storage.ts`、`stores/playerStore.ts`、`app/settings.tsx`）**：
   - `LastPlaybackError` 新增可選 `detail?: string` 欄位（`sanitizePlaybackErrorDetail` 去除完整 URL 僅留 `[host:...]`、遮罩敏感 query/token、截斷 200 字）。
   - `LastPlaybackErrorManager` 與 `AppErrorLogManager` 的 `message` 皆包含 `errorType` 與脫敏後的原始錯誤摘要。
   - 設定頁診斷區（手機與 TV/平板）支援顯示 `lastPlaybackError.detail`（若未已含於 `message` 內則獨立一行顯示 `詳細：...`）。
3. **換源保留位置（`stores/playerStore.ts`）**：
   - 同集換源時記錄目前 `status.positionMillis`（`> 5000ms` 才記；若目前 `<= 5000ms` 但既有 `initialPosition > 5000ms` 如續播開頭失敗則保留既有值），寫入 `initialPosition`，交由 `useVideoHandlers` 的 `onLoad` 既有有界 seek 邏輯接續；換集（`playEpisode`）仍清為 `0`。
4. **防重複觸發與上限（`stores/playerStore.ts`、`utils/playbackWatchdog.ts`）**：
   - `handleVideoError` 新增 `_handlingErrorKey` in-flight guard（同一 `episodeIndex|failedUrl` 處理中直接 `return`，`try/finally` 與 `reset()` 清除）。
   - `MAX_AUTO_SOURCE_SWITCHES` 由 `3` 提高至 **`5`**；刻意**不**在 `isPlaying`/`onReadyForDisplay` 時重置計數，搭配 `failedSources` 防止不穩定來源無限換源迴圈。
5. **白話提示與全失敗選源 modal（`utils/playbackError.ts`、`stores/playerStore.ts`、`app/play.tsx`）**：
   - `ssl` →「此來源憑證異常，正在自動換源」
   - `network` →「此來源連線失敗，正在自動換源」
   - `other` →「此來源播放失敗，正在自動換源」
   - 全失敗（達上限或無備用源）→「所有來源都無法播放，請手動選源或返回」，若有可選來源（`searchResults.length > 0`）自動開啟選源 modal（`showSourceModal: true`）；`app/play.tsx` 錯誤畫面同步掛載 `<SourceSelectionModal />`，並在 modal 開啟時關閉背景按鈕 `hasTVPreferredFocus` 防焦點競爭。

#### 任務 B：音量疊加增強與 Effect 狀態可見
1. **參數疊加表（`services/audioVolume.ts` ↔ `android/app/src/main/java/com/oriontv/audiovolume/AudioVolumeModule.kt`）**：

   | 參數 | `standard`（約 +14dB） | `strong`（約 +22dB） | 說明 |
   | --- | --- | --- | --- |
   | `inputGainDb` | `+10.0 dB` | `+14.0 dB` | `DynamicsProcessing` 輸入增益 |
   | `mbcThresholdDb` | `-26.0 dB` | `-30.0 dB` | 更早介入壓縮高響度廣告 |
   | `mbcRatio` | `3.0` | `4.0` | 壓縮比 |
   | `mbcAttackMs` / `mbcReleaseMs` | `5 ms` / `200 ms` | `5 ms` / `200 ms` | 放緩釋放時間降低對白抽吸 |
   | `mbcPostGainDb` | `+4.0 dB` | `+6.0 dB` | MBC 後補償增益 |
   | `limiterThresholdDb` / `limiterRatio` | `-1.5 dB` / `10.0` | `-1.5 dB` / `10.0` | 硬限幅防爆音（不變） |
   | `loudnessStackGainMb`（新增） | `600 mB` | `1000 mB` | SDK >= 28 與 `DynamicsProcessing` 同時疊加之 `LoudnessEnhancer` 增益 |
   | `loudnessGainMb`（fallback） | `1400 mB` | `2200 mB` | SDK < 28 或 `DynamicsProcessing` 失敗時之單獨 fallback 增益 |

2. **原生疊加與狀態回報（`AudioVolumeModule.kt`）**：
   - SDK >= 28：先建 `DynamicsProcessing(0, 0, config)`，成功後再疊加 `LoudnessEnhancer(0)`（`loudnessStackGainMb`），兩者皆成功回傳 `"dynamics+loudness"`；僅 DP 成功回傳 `"dynamics"`；DP 失敗則 fallback `LoudnessEnhancer(loudnessGainMb)` 成功回傳 `"loudness"`；皆失敗回傳 `"error:dp=...;le=..."`。
   - SDK < 28：僅建 `LoudnessEnhancer(loudnessGainMb)`。
3. **狀態可見與導航安全釋放（`stores/settingsStore.ts`、`components/settings/AudioVolumeSection.tsx`、`app/play.tsx`、`components/LivePlayer.tsx`）**：
   - `settingsStore` 新增執行期狀態 `audioVolumeEffectStatus`（不寫入 AsyncStorage）。
   - `AudioVolumeSection` 顯示「`目前狀態：...`」（由 `formatAudioVolumeStatus` 解析），檔位標示改為「`標準（約 +14dB）`」／「`強（約 +22dB）`」；進入設定頁或切換檔位時主動呼叫 `applyAudioVolumeMode` 取得實際狀態。
   - **離開設定頁釋放策略**：確認 `app/live.tsx` 可經 `TvTopNav`／空狀態 `router.push("/settings")` 在 `LivePlayer` 仍掛載時進入設定頁，因此新增輕量 `acquireAudioVolumeSession` / `releaseAudioVolumeSession` / `releaseAudioVolumeIfIdle` 計數——從直播推入設定頁離開時不誤釋放音效；從首頁等非播放頁進設定離開時正常釋放，避免 session 0 殘留影響其他 App。
   - `app/play.tsx` 未新增任何 UI，僅同步將 `applyMode` 狀態寫入 `settingsStore`。

### 版本與不迴歸檢查
- `android/app/build.gradle`：`versionCode 13` → `14`（維持 `com.oriontv` 與 debug keystore 簽名）。
- 設定頁版本字樣全數更新為 `JOJO TV 改版 v14（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx`），UI 無 `v13` 殘留。
- 保留 v13 廣告過濾（預設關閉）、分類擴充、焦點鏈、直播條列換台、返回還原與自動更新關閉；所有新增/改動 `Pressable` 維持函式 `style`、無 inline ref callback。

### 待真機驗證項（v14）
1. **ffzy SSL 自動換源與位置保留**：播放超過 5 秒後遇到 SSL / 網路錯誤，確認顯示白話提示、自動換源並正確接續原播放位置；換集則從頭開始不誤跳。
2. **全失敗與手動選源 modal**：無可用源或達 5 次上限時顯示「所有來源都無法播放，請手動選源或返回」並自動開啟選源 modal，遙控焦點與返回鍵順暢（先關 modal 再離開）。
3. **診斷原始錯誤**：設定頁「最近錯誤診斷」是否顯示 `errorType` 與脫敏後的例外類名/host（無完整 URL query/token）。
4. **音量三檔聽感與 Effect 狀態顯示**：設定頁「目前狀態」實際回報字串（`dynamics+loudness@session` / `dynamics+loudness@global` / `loudness@session` / `error:...`）；`關` / `標準（約 +14dB）` / `強（約 +22dB）` 三檔感知音量差異；廣告段不爆音、對白無明顯抽吸感。
5. **退出播放與設定頁釋放**：離開播放頁、直播頁或非播放路徑的設定頁後，其他 App／系統提示音量是否恢復正常；從直播進入設定再返回直播時音效是否維持正常。

#### 第二輪補強：音量 Effect 改掛播放器真 Audio Session（避免 session 0 deprecated 無效）
- **根因與證據**：
  - Android 官方文件明載將 insert effect（`DynamicsProcessing` / `LoudnessEnhancer`）掛載於 audio session `0`（global output mix）已 deprecated，許多 Android TV 裝置對此不作用——研判為 v14 第一輪強檔仍無感的主因。
  - `expo-av` 內部結構已於 `node_modules/expo-av` 驗證：`expo.modules.av.video.VideoView` 含 `private PlayerData mPlayerData`；`PlayerData` 宣告 package-private `abstract int getAudioSessionId()`，子類 `SimpleExoPlayerData` 與 `MediaPlayerData` 皆以 `public int getAudioSessionId()` 覆寫並回傳播放器真實 session ID（未建立時回 `0`）。
  - 額外發現：`android/gradle.properties` 已開啟 `android.enableProguardInReleaseBuilds=true`，檢查既有 `mapping.txt` 確認 R8 將 `VideoView` 混淆為 `expo.modules.av.video.g`、`mPlayerData` 混淆為 `k`、`getAudioSessionId()` 混淆為 `A0`；若未補 keep 規則，release APK 反射必失敗並永遠退回 `@global`。
- **修法**：
  1. **`AudioVolumeModule.kt`**：`applyMode` 於鎖外先透過 UI thread（已在 UI thread 直接執行；否則 `UiThreadUtil.runOnUiThread` + `CountDownLatch(1)` 有界等待 `500ms`，防死鎖）從 `currentActivity?.window?.decorView` 以有界迭代 DFS（上限 `2000` 節點、深度 `40`）搜尋 `expo.modules.av.video.VideoView`（優先可見 `isShown` 且 `sessionId > 0`），反射讀取 `mPlayerData` 並呼叫 `getAudioSessionId()`；全程 `try/catch` 失敗回 `0`。
  2. **Effect 掛載與狀態後綴**：`sessionId > 0` 時 `DynamicsProcessing` 與 `LoudnessEnhancer` 皆掛該 session，回傳 `@session` 後綴（如 `dynamics+loudness@session`、`loudness@session`、`dynamics@session`）；找不到（設定頁無播放器或播放器未建立）時 fallback session `0` 並附 `@global` 後綴。記錄 `activeAudioSessionId`，`releaseInternal()` 時一併清除。
  3. **保留參數與 session 計數**：`STANDARD_PARAMS`（標準 `+14dB` 疊加）與 `STRONG_PARAMS`（強 `+22dB` 疊加）及 JS 端 `activePlaybackSessions` 計數邏輯維持不變。
  4. **ProGuard / R8 keep 規則（`android/app/proguard-rules.pro`）**：僅針對 `expo.modules.av.video.VideoView { PlayerData mPlayerData; }`、`PlayerData { int getAudioSessionId(); }` 與 `* extends PlayerData { public int getAudioSessionId(); }` 加最小 keep 規則，確保 release APK 反射名稱不被混淆。
  5. **狀態顯示（`services/audioVolume.ts`）**：`formatAudioVolumeStatus` 解析 `@session`／`@global` 後綴（`error:` 前綴優先處理避免誤切），分別顯示「`已啟用（播放器 session，...）`」或「`已啟用（全域混音，可能不作用，...）`」；無後綴舊字串維持相容。
  6. **JS 觸發點補強（`hooks/useVideoHandlers.ts`、`components/LivePlayer.tsx`）**：兩處播放 `onLoad` 皆非阻塞 re-apply 目前 `audioVolumeMode` 並更新 `audioVolumeEffectStatus`（具 `isMountedRef` 防護），確保播放器建立及換源／換集後 effect 改掛至真實 session。
- **待真機驗證補充**：從播放中（或直播中）切到設定頁查看「目前狀態」，確認是否顯示「`播放器 session`」；以及開啟強檔播放時是否較第一輪 `@global` 有明顯音量提升且廣告不爆音。
- **APK 資訊（監督者補）**：Jest 244/245（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL 3m59s。APK JOJO-TV-v14.apk 66,259,717 bytes、com.oriontv、versionCode 14、versionName 1.3.14、簽名 SHA-256 與 v13 相同（fac61745…）；dex 內 mPlayerData/getAudioSessionId/VideoView 名稱保留確認。已上傳 gdrive「TV APK」（rclone 清單確認）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v14.apk（200、Content-Length 相符）。備份 jojo-tv-v13-backup.patch 與 jojo-tv-v14.patch。


---

## v15（2026-12-23）音量強壓縮正規化：移除 LoudnessEnhancer 疊加、壓低廣告與正片響度差

### JOJO 回報
- v14 實測「音量有變大，但連廣告的聲音都變很大」。
- 真播放器 audio session 增益已生效；問題在於增益結構本身把正片與廣告等量放大。

### 診斷
1. **處理鏈順序與模組開關**：`inputGain → PreEQ（關）→ MBC（1 band，`cutoffHz = 20000` 全頻）→ PostEQ（關）→ Limiter`。`noiseGateThresholdDb = -90`、`expanderRatio = 1` 代表雜訊門與擴展皆關閉。
2. **threshold 語意與 v14 有效門檻**：`DynamicsProcessing` MBC 的 `mbcThresholdDb` 是經過 `inputGain` / `preGain` 後電平的 dBFS。
   - v14 標準：`inputGain +10 dB`、`mbcThreshold -26 dBFS` → 有效輸入門檻 `-36 dBFS`；`mbcRatio = 3.0`。
   - v14 強：`inputGain +14 dB`、`mbcThreshold -30 dBFS` → 有效輸入門檻 `-44 dBFS`；`mbcRatio = 4.0`。
   - 雖兩者皆會壓縮正片與廣告，但 `ratio 3 / 4` 太低，且前置 `+10 / +14 dB` 先推高廣告峰值。
3. **LoudnessEnhancer 疊加繞過壓縮比**：v14 在 SDK ≥ 28 同時建立 `DynamicsProcessing` 與 `LoudnessEnhancer`（`+6 / +10 dB`）。`LoudnessEnhancer` 為獨立 insert effect，其增益不經 MBC 壓縮比（實際先後順序由系統 effect chain 決定），結果把正片與廣告等量放大。

### v14 → v15 參數對照表（`services/audioVolume.ts` ↔ `AudioVolumeModule.kt`）

| 參數 | v14 `standard` | v15 `standard` | v14 `strong` | v15 `strong` | 調整理由 |
| --- | --- | --- | --- | --- | --- |
| `inputGainDb` | `10` | `0` | `14` | `0` | 歸零使 `threshold` 語意直接對輸入，避免廣告峰值先被推高 |
| `mbcThresholdDb` | `-26`（有效 `-36`） | `-38`（有效 `-38`） | `-30`（有效 `-44`） | `-40`（有效 `-40`） | 讓對白與廣告穩定落入壓縮區 |
| `mbcRatio` | `3` | `12` | `4` | `16` | 壓縮輸出差約為「輸入差 / ratio」 |
| `mbcAttackMs` | `5` | `3` | `5` | `3` | 較快抓取廣告起始瞬態 |
| `mbcReleaseMs` | `200` | `400` | `200` | `500` | 慢釋放降低對白抽吸與音樂泵浦 |
| `mbcKneeWidthDb` | `6` | `10` | `6` | `10` | 較寬軟拐點使壓縮過渡平緩 |
| `mbcPreGainDb` | `0` | `0` | `0` | `0` | 維持 0 |
| `mbcPostGainDb` | `4` | `23` | `6` | `29` | makeup 補回正片至約 v14 響度 |
| `mbcCutoffHz` | `20000` | `20000` | `20000` | `20000` | 單頻段全頻 |
| `mbcNoiseGateThresholdDb` | `-90` | `-90` | `-90` | `-90` | 關閉雜訊門 |
| `mbcExpanderRatio` | `1` | `1` | `1` | `1` | 關閉擴展 |
| `limiterThresholdDb` | `-1.5` | `-3.5` | `-1.5` | `-3.5` | 兩檔統一上限，保留峰值餘裕 |
| `limiterRatio` | `10` | `20` | `10` | `20` | 僅處理峰值 |
| `limiterAttackMs` | `1` | `1` | `1` | `1` | 快速抓峰值 |
| `limiterReleaseMs` | `60` | `100` | `60` | `100` | 平緩恢復 |
| `limiterPostGainDb` | `0` | `0` | `0` | `0` | 維持 0 |
| `loudnessStackGainMb` | `600` | **移除** | `1000` | **移除** | 移除 LE 疊加，SDK ≥ 28 成功僅回 `dynamics@session/@global` |
| `loudnessGainMb`（僅 fallback） | `1400` | `800` | `2200` | `1200` | 保守增益；僅 DP 失敗或 SDK < 28 使用，此路徑無 MBC、廣告壓制有限 |

### 增益鏈估算表（僅為估算，非實測）
> 假設：穩態電平、正片輸入 `-30 dBFS`、廣告輸入 `-12 dBFS`（皆高於 knee 上緣）、RMS 電平未觸 limiter；v14 的 `LoudnessEnhancer` 以平坦 `+6 / +10 dB` 估算，其實際內部限幅與 effect chain 順序未知；`attack` 暫態、crest factor 與頻譜差異皆未建模。

| 版本 / 檔位 | 正片輸出估算（dBFS） | 廣告輸出估算（dBFS） | 廣告－正片差（dB） | 備註 |
| --- | --- | --- | --- | --- |
| v14 `standard` | `-14.0` | `-8.0` | `6.0` | 疊加 LE `+6 dB` |
| v14 `strong` | `-10.5` | `-6.0` | `4.5` | 疊加 LE `+10 dB` |
| v15 `standard` | `-14.3` | `-12.8` | `1.5` | 正片約維持 v14（估算增益 `+15.7 dB`） |
| v15 `strong` | `-10.4` | `-9.3` | `1.1` | 正片約維持 v14（估算增益 `+19.6 dB`） |

### 程式碼與介面變更
- `services/audioVolume.ts`：移除 `loudnessStackGainMb`、更新 v15 參數與理由註解、`AUDIO_VOLUME_MODE_GAIN_LABELS` 改為「標準 +16dB」／「強 +20dB」；`formatAudioVolumeStatus` 保留解析舊 `dynamics+loudness` 字串相容但標籤已更新。
- `android/app/src/main/java/com/oriontv/audiovolume/AudioVolumeModule.kt`：移除 `loudnessStackGainMb`、`STATUS_DYNAMICS_AND_LOUDNESS` 與疊加 LE 邏輯；SDK ≥ 28 且 `DynamicsProcessing` 成功時僅回傳 `dynamics@session` / `dynamics@global`；僅在 DP 失敗或 SDK < 28 時 fallback `LoudnessEnhancer` `800 / 1200 mB`。
- `components/settings/AudioVolumeSection.tsx`：選項改為「標準（約 +16dB）」「強（約 +20dB）」，手機與 TV 說明文案改為強壓縮正規化描述（維持函式 `style`、無 inline ref callback、焦點邏輯不變）。
- 版本 bump：`android/app/build.gradle` `versionCode 14 → 15`（保留 `versionName "1.3.14"`、`com.oriontv`、debug keystore）；`app/settings.tsx` 與 `components/settings/UpdateSection.tsx` 版本字樣改為 `JOJO TV 改版 v15（基於 1.3.14）`。
- 測試更新：`services/__tests__/audioVolume.test.ts`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts`。

### AGC 評估（不採用）
- Android `AutomaticGainControl` 為錄音／語音導向，可用性高度依賴 OEM 實作，不提供目標電平與門檻控制，且掛載於播放 session 不可靠，故不採用；改以慢 release、高 ratio 的靜態 `DynamicsProcessing` MBC 作為近似 leveling。

### 物理限制
1. 單純電平壓縮無法分辨廣告與正片高潮片段（爆炸、大音量配樂亦會被壓）。
2. 動態壓平、停頓處底噪被 makeup 抬升、以及響段後約半秒背景較壓／音樂泵浦屬固有取捨。
3. `attack 3ms` 首數毫秒內的瞬態仍可能短暫衝過（由 limiter 承接峰值）。
4. 不同來源的實際響度與 crest factor 差異仍可能造成感知音量差。

### 待真機驗證項
1. 正片音量是否與 v14 相當。
2. 廣告段響度是否明顯壓至接近正片。
3. 有無明顯對白抽吸、音樂泵浦或破音削波。
4. 停頓安靜段底噪是否在可接受範圍。
5. 直播音量與上下切台穩定性。
6. 播放中進設定頁，狀態是否顯示 `dynamics@session`（不再出現 `dynamics+loudness`）。
7. 關／標準／強三檔切換與重開 App 持久化。
8. 退出播放／直播後是否正常釋放音效，不影響其他 App。

- **APK 資訊（監督者補）**：agy 實作（Helium High）、監督者審 diff 並親自複跑 Jest 244/245（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors（2 個既有 import/first warnings）；Gradle assembleRelease BUILD SUCCESSFUL 6m02s。APK JOJO-TV-v15.apk 66,258,925 bytes、com.oriontv、versionCode 15、versionName 1.3.14、簽名 SHA-256 與 v14 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 清單確認大小相符）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v15.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v14-backup.patch（+untracked tar，改前）與 jojo-tv-v15.patch（+untracked tar）。


---

## v16（2026-12-23）動態響度壓制（Visualizer AGC ducking）

### 背景與監督者實測證據（2026-12-23，兩部片同一廣告塊，ffmpeg loudnorm + 逐秒 RMS）
- JOJO 真機回報 v15「廣告還是大聲」。靜態 MBC 模型（假設正片 `-30` / 廣告 `-12`）與真實電平不符，且靜態壓縮無法區分「持續大聲」與「瞬態峰值」。

| 片段類型 | Integrated (LUFS) | 整體 RMS (dBFS) | 逐秒 RMS 中位 (dBFS) | 逐秒 RMS p10 (dBFS) | 峰值 (dBFS) | LRA |
| --- | --- | --- | --- | --- | --- | --- |
| 廣告塊（25.8s） | `-18.22` | `-20.8` | `-21.56` | `-23.28` | `-5.1` | `4.3` |
| 正片對白窗（60s 多窗） | `-15.2 ~ -20.8` | — | `-24.4 ~ -29.4`（安靜 `-42.9`） | `-33.8 ~ -48.7` | `-1.2 ~ -5.9` | — |

- 結論：廣告持續 RMS 比典型對白中位高約 `3–8 dB`、底噪（p10）高 `10–25 dB`（持續大聲、幾乎無停頓）；v16 改閉迴路動態壓制：量測實際輸出 RMS，廣告突入快速 ducking、回正片緩慢恢復。

### 設計與控制器參數（單一真相來源：`services/agcController.ts` ↔ `AgcController.kt`）
- 靜態 `DynamicsProcessing` 參數維持 v15 完全不變（`inputGain 0`、`threshold -38/-40`、`ratio 12/16`、`makeup +23/+29`、`limiter -3.5`）；AGC 透過 `dynamicsProcessing.setInputGainAllChannelsTo(gainDb)` 動態調整（`gainDb ∈ [-20, 0]`，只 ducking、永不超過 v15 靜態增益）。

| 參數 | `standard` | `strong` | 說明 |
| --- | --- | --- | --- |
| `targetRmsDb` | `-16.0` | `-13.0` | 目標輸出 RMS（dBFS） |
| `deadbandDb` | `1.0` | `1.0` | 死區，避免微幅震盪 |
| `attackStepMaxDb` | `1.5` | `1.5` | 每 tick 最多降 `1.5 dB`（最快 `30 dB/s`） |
| `releaseFastStepDb` | `0.15` | `0.15` | `smoothed < target - 4` 時快速恢復（`3 dB/s`） |
| `releaseSlowStepDb` | `0.06` | `0.06` | `smoothed < target - 1` 時慢速恢復（`1.2 dB/s`） |
| `silenceGateDb` | `-40.0` | `-40.0` | 靜音閘門（8-bit 量化底噪約 `-42 dB`），低於閘門凍結增益防泵浦 |
| `gainMinDb` / `gainMaxDb` | `-20.0` / `0.0` | `-20.0` / `0.0` | 只 ducking |
| `smoothAttackAlpha` / `smoothReleaseAlpha` | `0.6` / `0.08` | `0.6` / `0.08` | 快攻、慢放非對稱 EMA |
| `tickIntervalMs` | `50` | `50` | 專用 `HandlerThread("AudioVolumeAgc")` 取樣間隔 |

- **閉迴路增益差補償（重要實作修正）**：每 tick 更新 `gainDb` 後，同步修正 `smoothedRmsDb += (gainDb - prevGainDb)`。原因：若不補償，自身 ducking 步階會滯留在 `0.08` 慢放 EMA 中，導致 `-9 dB` 廣告過沖至 `-11.37 dB`（輸出 `-20.37 dB`，比目標低 `4.4 dB`）；補償後精確收斂於 `-6.00 dB`（輸出 `-15.00 dB`，即 target + deadband）。
- **原生 Visualizer**：`captureSize` clamp 至 `<= 1024`（以實際 `visualizer.captureSize` 配置緩衝）、`setScalingMode(SCALING_MODE_AS_PLAYED)`（保留絕對電平；NORMALIZED 會把波形拉滿刻度、破壞 RMS 量測，監督者修正）；8-bit unsigned 波形中心 `128` 計算 RMS dBFS（`rms = 0` 視為 `-60`）；`gainDb` 變化 `>= 0.05 dB` 才呼叫 `setInputGainAllChannelsTo`；連續 `getWaveForm` 錯誤達 `20` 次時停止 AGC 並將 `inputGain` 歸零（不影響靜態 DP 與播放）。
- **生命週期**：同模式重套用（換源/換集 `onLoad`）保留 `gainDb` 與平滑狀態（新 DP 直接套用 `initialInputGainDb`，session 未變保留 Visualizer，session 改變重掛）；切換 `standard <-> strong` 重置 `gainDb = 0`；`off` / `release` / `invalidate` / `onCatalystInstanceDestroy` 停止執行緒、釋放 Visualizer 並重置。

### 權限行為與狀態字串
- **啟動條件**：SDK ≥ 28、DP 成功、播放器真 `sessionId > 0`、`RECORD_AUDIO` 已授權（Manifest 已宣告，未修改）。
- **JS 權限請求（`ensureAudioVolumePermission`）**：非 Android 回 `true`；Android 先 `check`，未授權則 `request`（繁中說明「僅量測播放響度以自動壓低廣告音量，不會錄音或上傳」）。設定頁點選 `standard`/`strong`（即使已選中同一檔）皆會先確認/補請求權限再重套用；`off` 不請求。

| 狀態字串 | 意義 |
| --- | --- |
| `dynamics+agc@session` | 靜態 DP ＋ Visualizer 動態壓制皆已啟用 |
| `dynamics@session\|agc-denied` | 靜態 DP 運作中，`RECORD_AUDIO` 未授權 |
| `dynamics@session\|agc-unavailable` / `dynamics@global\|agc-unavailable` | 靜態 DP 運作中，AGC 不可用（全域混音或 Visualizer 啟動失敗） |
| `loudness@session\|agc-unavailable` / `loudness@global\|agc-unavailable` | LE fallback 運作中，AGC 不可用 |
| `off` / `error:...` | 與既有格式一致 |

### 物理限制與注意事項
1. **Visualizer 量測點為播放器 session 輸出**：部分機上盒 ROM 可能回報無效波形或受系統音量/輸出路由影響。
2. **8-bit 波形量化**：底噪約 `-42 dB`，故 `silenceGateDb` 設為 `-40 dB`。
3. **`SCALING_MODE_AS_PLAYED`**：保留絕對電平供 RMS 量測；部分 ROM 仍可能對 Visualizer 波形做額外縮放，真機以 logcat gain 變化驗證。
4. **恢復時間特性（監督者修正）**：deadband `2.0 -> 1.0`、releaseFast `0.10 -> 0.15`（`3 dB/s`）、releaseSlow `0.025 -> 0.06`（`1.2 dB/s`）；模擬廣告 `-9 dB` 階躍 300ms 內 gain <= -4、1.5s 收斂輸出 `-15 dB`，回對白 `-17 dB` 後 4s 內 gain 回到 >= -1。
5. **靜音即時凍結（監督者修正）**：即時量測 `<= -40 dB` 立即凍結增益（不等 smoothed 衰減），模擬 3s 靜音增益漂移 <= 0.5 dB。
6. **TV Box 權限對話框**：需用遙控器方向鍵／確認鍵操作授權；未授權時自動退回 v15 靜態壓縮，不影響播放。

### 待真機驗證清單（v16）
1. 設定頁點選「標準」／「強」是否正確彈出 `RECORD_AUDIO` 權限框，遙控器可完成允許／拒絕。
2. 播放中（正片／直播）進設定頁，確認狀態顯示 `dynamics+agc@session`（拒絕權限時顯示 `dynamics@session|agc-denied`）。
3. 量子廣告突入時是否快速壓低且無過沖悶音；回正片對白時恢復是否自然（評估約 2-4s 恢復速度）。
4. 對白停頓與安靜場景有無泵浦感或底噪起伏。
5. 換集／換源／直播上下切台是否維持穩定無閃退、無 `getWaveForm` 連續錯誤停止。
6. 退出播放／直播後 Visualizer 與 `HandlerThread` 是否正常釋放，不影響其他 App。
7. 檢查 `logcat -s AudioVolumeModule` 確認 AGC 啟動／停止／gain 變化（>= 3dB 節流）日誌正常。

- **APK 資訊（監督者補）**：agy 實作（Helium High）、監督者審 diff 並修正參數（deadband/release/靜音即時凍結/SCALING_MODE_AS_PLAYED）後親自複跑 Jest 256/257（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors（2 個既有 import/first warnings）；Gradle assembleRelease BUILD SUCCESSFUL 4m55s。APK JOJO-TV-v16.apk 66,268,986 bytes、com.oriontv、versionCode 16、versionName 1.3.14、簽名 SHA-256 與 v15 相同（fac61745…）；已上傳 gdrive「TV APK」（rclone 清單確認大小相符）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v16.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v15-backup.patch（+untracked tar，改前）與 jojo-tv-v16.patch（+untracked tar）。

---

## v17（2026-12-24）來源健康排序、iptv-org + EPG、Certum 根憑證與電影天堂實驗開關

> 改前監督者已備份 v16（`jojo-tv-v16-backup.patch`）。本版未動 LunaTV 後端、未新增/刪除/更換既有 LunaTV 點播來源、未改分類 45/35、音量 AGC、廣告過濾 Rule 1-4 與 15% 安全閥、自動換源保留位置與返回焦點/捲動還原；亦未抄任何 WebHTV / mytv-android 的 GPL 程式碼。

### 一、來源健康排序 + 直播 iptv-org & EPG

#### 1. 來源健康排序（`services/sourceHealth.ts`、`stores/detailStore.ts`、`stores/playerStore.ts`、`components/settings/SourceHealthSection.tsx`）
- **界線守住**：
  - 僅調整同一部片來源間的自動優先序；不增刪更換 LunaTV 點播源。
  - 手動選源（`setDetail`）永遠優先，既有 `detail: state.detail ?? finalResults[0] ?? null` 不變。
  - 廣告過濾開啟時，`isAdFilterFriendlySource`（量子、非凡、ikun）層級永遠排在健康分之前，不會被健康分擠掉。
  - `sourceHealthSortingEnabled` 預設 `true`，但冷啟動有效樣本 `< 3` 時分數為 `null`（中性 50），維持現行順序；設定頁可隨時關閉或重置統計。
- **設計參數**：
  - AsyncStorage key：`sourceHealth:v1`（上限 100 個來源，依 `updatedAt` 淘汰）。
  - 半衰期衰減：`14` 天（`old * 0.5^(ageDays/14)`），延遲總和與樣本數同步衰減。
  - 分數公式：`有效樣本 < 3` 回 `null`；否則 `70 * successRate + 30 * latencyFactor`（延遲 `<= 3000ms` 為 `1`、`>= 20000ms` 為 `0`，區間內 log 線性；無樣本為 `0.5`）。
  - 排序分桶：`Math.round((score ?? 50) / 5)` 高到低，`detailStore` 搜尋列表不加解析度鍵；`getNextAvailableSource` 依「可去廣告層級 > 健康分桶 > 解析度 > 原序」排序。
  - 記錄時機：`playerStore.handlePlaybackStatusUpdate` 首次 `isPlaying`（以 `playbackAttemptId` 去重）記成功與啟動延遲；`handleVideoError` 在本機廣告過濾清單 fallback early-return 之後、換源之前記失敗（`ssl` / `network` / `other`）；watchdog 不重複記錄。所有寫入皆 fire-and-forget，失敗靜默不阻塞播放。

#### 2. 直播 iptv-org 額外分組 + EPG 節目表（`services/m3u.ts`、`services/iptvOrg.ts`、`services/epg.ts`、`components/LivePlayer.tsx`、`app/live.tsx`）
- **授權與界線守住**：
  - iptv-org 資料為 **Unlicense（公共領域）**，於直播頁分組欄/列表標註「公開頻道：iptv-org（Unlicense）」。
  - `app/live.tsx` 先照現行邏輯載入使用者 `m3uUrl` 清單（預設播第一台、順序不變）；iptv-org 非同步附加在現有分組之後（`公開頻道·台灣`、`公開頻道·中文`，後者以 URL 去重並上限 300 台，各 10 秒逾時、失敗回空不影響現有直播）。若使用者未設 `m3uUrl` 或清單為空/失敗，才以 iptv-org 作為清單並播放第一台。
  - 單一公開串流壞掉僅影響該頻道；EPG 抓取/解析失敗完全靜默，顯示無節目表不報錯。
  - TV 頻道列與手機抽屜未新增任何 focusable 元素，TV `nextFocus*` 結構保持不變。
- **EPG 來源取捨與對應率**：
  - 來源：`https://epg.pw/xmltv/epg_TW.xml`（公開 XMLTV、繁體中文、實測約 329 頻道 / 5 萬節目 / 19MB）。
  - 取捨原因：iptv-org 官方預建 guide 已停發，kanya guide 對台灣台對應率為 0，故採用 epg.pw。
  - 台灣台對應採「`tvg-id` 去 `@feed` 後綴查 27 條人工 alias 表，再以正規化頻道名（去解析度後綴、小寫、去空白）比對 `display-name`」；採線性 `indexOf` 掃描避免大檔 regex 回溯卡頓。
  - 時間窗 `now - 6h` 至 `now + 24h`、每頻道上限 60 筆；20 秒逾時；記憶體 + AsyncStorage 快取（`epgCache:v1`，TTL 6 小時，僅存對應到的節目 JSON）。
  - 懶載入：開啟頻道列表或目前播放頻道屬 iptv-org 時才觸發抓取（單次）。TV 切台 overlay 新增可選「現在：… / 接著：…」，頻道列在頻道名下方顯示單行省略的目前節目名（無資料不顯示不跳動；已同步調整 `CHANNEL_ROW_ESTIMATED_HEIGHT = 68` 與 `MOBILE_DRAWER_ROW_ESTIMATED_HEIGHT = 64`）。

### 二、ffzy SSL（Certum 根憑證內嵌）
- **背景與查證**：`vip.ffzy-online2.com` 憑證鏈為 `DV TLS G2 R39 -> Certum Trusted Root CA (cross-signed by Trusted Network CA) -> Certum Trusted Network CA`。本機 `/etc/ssl/certs/` 兩張憑證指紋已核對一致：
  - `Certum_Trusted_Network_CA.pem`（SHA-256 `5C:58:46:8D:55:F5:8E:49:7E:74:39:82:D2:B5:00:10:B6:D1:65:37:4A:CF:83:A7:D4:A3:2D:B7:68:C4:40:8E`）
  - `Certum_Trusted_Root_CA.pem`（SHA-256 `FE:76:96:57:38:55:77:3E:37:A9:5E:7A:D4:D9:CC:96:C3:01:57:C1:5D:31:76:5B:A9:B1:57:04:E1:AE:78:FD`）
- **做法**：不使用 trust-all 或 hostname bypass；將上述兩張憑證複製至 `android/app/src/main/res/raw/` 與 `xml/res/raw/`（同步 `copy-config`），新增 `network_security_config.xml`（`base-config cleartextTrafficPermitted="true"` 維持 HTTP 與本機 `127.0.0.1:12346` 廣告代理，trust-anchors 包含 `system` + 兩張 `@raw/certum_*`），並於兩份 `AndroidManifest.xml` `<application>` 加上 `android:networkSecurityConfig="@xml/network_security_config"`（保留 `usesCleartextTraffic="true"`，`app.json` 已指向不更動）。

### 三、電影天堂實驗開關（預設關）
- **背景**：LunaTV 本機 API 需登入（401），未取得電影天堂 m3u8 樣本、無穩定特徵可加 Rule 5，故提供獨立實驗開關讓 JOJO 真機驗證移除 `#EXT-X-DISCONTINUITY` 標記於 ExoPlayer 的實際效果。
- **界線守住**：
  - 預設關閉（`movieHeavenStripEnabled?: boolean`，預設 `false`）。
  - 僅在 `adFilterEnabled && movieHeavenStripEnabled && isMovieHeavenSource(detail.source_name)`（电影天堂/電影天堂）同時成立時啟用，不影響其他來源與既有 Rule 1-4 / 15% 安全閥；直播清單仍受 live guard 保護不處理。
  - 實作：`services/m3u8AdFilter.ts` 新增純函式 `stripDiscontinuityTags` 與 `FilterStats.discontinuityStripped`（master 遞迴彙總）；`services/adFilterService.ts` 傳遞選項並在 `stripped > 0` 時視為 `filtered` 供本機清單使用；`components/settings/AdFilterSection.tsx` 新增第二個開關列「電影天堂實驗模式（預設關）」；`app/play.tsx` Toast 在 `discontinuityStripped > 0` 時優先顯示「實驗模式：已移除 N 個分段標記」。

### 四、UI 改版（TV 視覺細節強化）

- **`app/detail.tsx`（TV 海報模糊背景＋漸層融合）**：
  - 於 `<TvSafeArea>` 最底層加入絕對定位 `View`（`pointerEvents="none"`、`accessible={false}`、`importantForAccessibility="no-hide-descendants"`），內含既有 `detail.poster` 之 `<Image>`（`blurRadius={24}`、`resizeMode="cover"`、`opacity: 0.35`、`fadeDuration={0}`）並疊加 `expo-linear-gradient` `<LinearGradient>` 從上層淡遮罩（`rgba(18, 20, 23, 0.22)`）漸變融合至 `#121417`（`Colors.dark.background`），確保文字與按鈕可讀。
  - 無 `detail.poster` 或 `onError` 載入失敗時以 `posterBgFailed` state 停止渲染背景層，維持原 `#121417` 底色；未新增網路請求邏輯，亦未更動 `backBtnRef`、`primaryActionRef`、`nextFocus*` 與按鈕行為。
  - **效能考量**：`blurRadius` 於低階 Android TV 機上盒具合成成本，僅在詳情頁渲染單張靜態海報背景，不套用動畫或列表元件。
- **`components/PlayerControls.tsx`（雙層標題、進度條與按鈕分群）**：
  - 標題改為兩層：第一層大字片名（`numberOfLines={1}`、`ellipsizeMode="tail"`）；第二層膠囊 badge 列（集名、第 `N/M` 集、來源名、以及淡綠 `已去廣告 N 段` badge）。去廣告段數以 `usePlayerStore` 原始值 selector 讀取（比對 `episodeIndex` 避免殘留上一集數據，並避免 Zustand v5 新物件重繪迴圈），無資料時不顯示該 badge；來源名優先取 `resources` 找不到再 fallback `detail.source_name`。
  - 進度條主色選用品牌綠 `#34D399`（`Colors.dark.focusBorder`），與全 App 焦點外框與選中態視覺一致，並加上 14×14 圓點 thumb（白邊＋淡綠陰影，`pointerEvents="none"`）；拖曳與遙控 seek 行為與 `focusable={false}` 未改。
  - 底部按鈕順序與行為完全不變，於「片尾」與「選集」之間加入非聚焦垂直分隔線（播放控制群 vs 功能群）。未修改 `app/play.tsx` 傳參介面。
- **`components/VideoCard.tv.tsx`（移除隨機淡入延遲與缺圖佔位）**：
  - 移除 `Math.random() * 140` 隨機淡入延遲，改為固定 `duration: 240`、無延遲。
  - 新增 `imageError` state（隨 `posterUri` 變更重置）與 `useMemo`/`useCallback` 穩定化 `posterUri`、`posterSource`、`handleImageError`；缺圖或載入失敗時渲染深色底（`Colors.dark.surface`）＋片名文字佔位（最多 3 行省略）；成功載入維持原樣，保留 `React.memo`、穩定 props 與無 inline ref。
- **`components/TvTopNav.tsx`（獨立時鐘與品牌播放圖示）**：
  - 右側新增獨立 `TvClock` 元件（`React.memo`、`useEffect` 每 30 秒檢查、`prev === next` 僅在分鐘變化時更新 state、`tabular-nums` 等寬數字、不可聚焦 `Text`），不觸發整列 `TvTopNav` 重繪。
  - 原 `brandDot` 圓點換為綠色（`#34D399`）lucide `Play` 實心圖示（`size={12}`，容器 `14×14`），不擠壓導覽列；保留完整 5 路由、函式 `style` 與明確 `nextFocus*` 焦點鏈。
- **待真機驗證（UI 改版）**：
  1. 低階 Android TV 機上盒進入詳情頁時，`blurRadius={24}` 海報背景的進入流暢度與文字對比可讀性，以及缺圖/斷網時是否正確退回 `#121417` 純色背景。
  2. 播放控制列兩層標題與膠囊 badge（含去廣告淡綠 badge）在長片名與多 badge 下的換行/省略，以及 `#34D399` 進度條與 14×14 thumb 在 `960×540` / `1920×1080` 的視覺對齊與按鈕分群間距。
  3. 列表滑動與捲動還原時 `VideoCard.tv` 無隨機延遲的視覺一致性，以及缺圖/壞圖深色片名佔位呈現。
  4. `TvTopNav` 右側 `HH:MM` 時鐘在 `960×540` 小螢幕與登出鈕/`rightLabel` 並存時是否不擠版、跨分鐘自動更新且不干擾遙控焦點。

### Neon 審查修復
1. **`app/live.tsx` EPG 競態修復**：以 `epgSessionGenRef` 取代 effect cleanup 取消，EPG 請求啟動後不因 `shouldTriggerEpg` / `currentChannel.origin` 變動而中止（僅 unmount 或 `m3uUrl` 變更時遞增 generation 失效）；加入 `epgInFlightRef` 防重入；僅成功拿到非空 map 後標記 `epgFetchedRef = true`；失敗/空結果清除 in-flight 並設 5 分鐘 cooldown（`EPG_RETRY_COOLDOWN_MS`），避免連續失敗反覆抓 19MB。
2. **`services/epg.ts` 快取 `coveredNames` 子集檢查**：快取 payload 記錄 `coveredNames`（已解析的正規化候選名稱集合）；命中快取時若本次 `channels` 含未覆蓋的候選名稱，或為缺少 `coveredNames` 的舊格式快取，視為未命中重抓（保留 `inFlightFetch` 合併保護）。
3. **`services/sourceHealth.ts` 競態與時間回跳保護**：(a) `recordSourceSuccess` / `recordSourceFailure` 在 `cachedMap === null` 時 `await loadSourceHealth()` 後改讀最新 `cachedMap`，避免併發紀錄互相覆蓋；(b) 新增 `cacheEpoch`，`resetSourceHealth` 遞增、`loadSourceHealth` 寫回 `cachedMap` 前驗證 epoch 未變（`finally` 亦比對 `loadPromise === promise`）；(c) `updatedAt`、`lastSuccessAt`、`lastFailureAt` 採 `Math.max(..., now)` 防止系統時間回跳導致時間戳倒退。
4. **`stores/detailStore.ts` 冷啟動首輪排序**：`processAndSetResults` 在 `set` 前 `await loadSourceHealth().catch(() => {})`（已載入時立即 resolve，並補 `signal.aborted` 檢查），確保冷啟動首輪搜尋結果即讀到持久化健康資料。
5. **`services/epg.ts` 自閉合標籤處理**：`<channel>`、`<programme>`、`<display-name>`、`<title>` 掃描加入邊界 `/` 判斷與 `isSelfClosingTag`，遇到 `/>` 結尾立即跳過不吞噬後續標籤。
6. **`services/epg.ts` 屬性 RegExp 快取與分批非同步解析**：`getXmlAttr` 預編譯靜態 RegExp（`id` / `channel` / `start` / `stop` 等快取）；新增 `parseXmltvProgrammesAsync`（每 2000 筆 `<programme>` `await setTimeout(0)` 讓出主執行緒）供 `fetchEpgForChannels` 使用，並保留同步版 `parseXmltvProgrammes` 供測試與相容（共用核心掃描邏輯確保結果一致）。
7. **`services/epg.ts` 時間窗與正規化單一鍵去重**：`EPG_WINDOW_PAST_MS` 由 6 小時改為 `0`（改保留 `stop > now`，涵蓋進行中長片、排除已結束節目），`EPG_WINDOW_FUTURE_MS` 由 24 小時縮為 12 小時；解析與快取 `programmesByName` 以正規化名稱單一鍵去重，避免 alias 名與頻道名重複儲存。
8. **`services/epg.ts` `getNowNext` 零配置線性掃描**：移除 `slice().sort()`，改為線性掃描取得 `now`（`start <= now < stop` 中最早開始）與 `next`（`start > now` 中最小 `start`；若重疊則略過早於 `nowProg.stop` 者），零陣列配置並支援未排序輸入。
9. **UI 採納修復（`PlayerControls.tsx`、`detail.tsx`、`VideoCard.tv.tsx`、`TvTopNav.tsx`）**：`PlayerControls` 的 `progressRatio` 加 `Number.isFinite` 防 NaN/undefined、seeking 時時間文字同步顯示 `progressRatio * durationMillis`、`timeText` 加 `tabular-nums`、集數 badge 加 `currentEpisodeIndex >= 0` 防呆；`detail.tsx` 與 `VideoCard.tv.tsx` 改記錄 `failedPosterUri` 比對目前 URI 取代 boolean+`useEffect` 重置消除競態閃爍，`detail.tsx` 前景海報空/失敗 URI 改顯示片名佔位、背景海報加 `resizeMethod="resize"`（維持 `blurRadius={24}`）；`TvTopNav` `TvClock` 改對齊下一分鐘整點（+50ms）的 `setTimeout` 遞迴排程並於 `AppState` 回到 `active` 時立即同步（不採用：store selector 改寫、淡入時長調整、`blurRadius` 降值）。

### 版本與文件
- `android/app/build.gradle`：`versionCode 16 → 17`（維持 `versionName "1.3.14"`、`com.oriontv`、debug keystore 簽名）。
- 設定頁版本字樣更新為 `JOJO TV 改版 v17（基於 1.3.14）`（`app/settings.tsx`、`components/settings/UpdateSection.tsx` 及測試斷言）。
- `AGENTS.md` 更新直播源授權原則註記。

### 待真機驗證清單（v17）
1. **來源健康排序**：累積 3 次以上成功/失敗後，確認同片來源順序依健康分調整、冷啟動維持原序、廣告過濾開啟時量子等友好源不被擠掉、手動選源不被覆寫、設定頁列表最多顯示 10 筆與「重置統計」按鈕遙控可達且生效。
2. **iptv-org 額外分組**：有設 `m3uUrl` 時既有分組/預設第一台不變，`公開頻道·台灣` 與 `公開頻道·中文` 附在後方；未設 `m3uUrl` 時可直接播公開頻道而不被空狀態擋住；底部來源註明顯示正確。
3. **EPG 顯示**：開啟直播列表或切換至 iptv-org 頻道後，確認台視/中視/華視/民視/TVBS/東森/三立等主要台灣台是否顯示目前節目名，切台 overlay 是否顯示「現在 / 接著」；無 EPG 頻道與網路異常時不報錯不跳版。
4. **ffzy SSL**：於 Android TV 真機播放 `vip.ffzy-online2.com` 等 Certum 鏈來源，確認不再出現 `CertPathValidatorException` / `SSLHandshakeException`；同時確認既有 HTTP 來源與 `127.0.0.1:12346` 廣告代理不受影響。
5. **電影天堂實驗開關**：確認預設關閉；開啟廣告過濾與實驗開關後播放電影天堂來源，觀察是否顯示「實驗模式：已移除 N 個分段標記」以及 ExoPlayer 實際是否跳過廣告或產生卡頓/跳段。
6. **TV 焦點鏈與手機版面**：設定頁 `adfilter -> 電影天堂實驗 -> sourceHealth -> audioVolume` 上下方向鍵順暢、無跳格或死按鈕；手機版面顯示正常。

- **APK 資訊（監督者補）**：agy 實作（功能四項+UI 四項）、Gemini Neon 兩輪審查（功能+UI）採納修復後監督者親自複跑 Jest 290/291（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors；Gradle assembleRelease BUILD SUCCESSFUL。APK JOJO-TV-v17.apk 66,301,484 bytes、com.oriontv、versionCode 17、versionName 1.3.14、簽名 SHA-256 與 v16 相同（fac61745…）、Manifest 含 networkSecurityConfig 且兩張 Certum 憑證資源入包；已上傳 gdrive「TV APK」+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v17.apk（HEAD 200、Content-Length 相符）。備份 jojo-tv-v16-backup.patch（+untracked tar，改前）與 jojo-tv-v17.patch（+untracked tar）。

---

## copy-config 路徑修正（2026-12-24）

### 根因
- 舊 `package.json` script `"copy-config": "cp -r xml/* android/app/src/*"` 靠 shell glob 展開僥倖落地：實際展開成 `cp -r xml/AndroidManifest.xml xml/res android/app/src/debug android/app/src/main`，最後一個參數 `android/app/src/main` 被當成目的目錄才碰巧寫進 `main/`。
- 副作用：同時把 `android/app/src/debug` 複製進 `android/app/src/main/debug/` 造成污染。
- 隱患：若 `android/app/src/` 底下新增排序在 `main` 之後的目錄（如 `release`），全部檔案就會整個錯位。

### 新 script（`scripts/copy-config.sh`）
- `package.json` 的 `copy-config` 改為 `sh scripts/copy-config.sh`（POSIX `sh`、`set -eu`，自動切換至 script 上層專案根目錄）。
- 明確 `mkdir -p` 與逐檔指定目的路徑複製（禁用 glob 當 destination），冪等 patch `MainApplication.kt`（找不到 anchor 行或已部分異常直接印 stderr 並 `exit 1`）與 `android/app/build.gradle` 的 `hermesCommand` `%OS-BIN%` → `linux64-bin` 佔位符。
- 結尾驗證：逐一 `test -f` 檢查 8 個落地檔、`AndroidManifest.xml` 含 `networkSecurityConfig`、`MainApplication.kt` 含 `AudioVolumePackage`（含 import 與 `packages.add`）、`android/app/build.gradle` 不含 `%OS-BIN%` 且含 `sdks/hermesc/linux64-bin/hermesc`、以及 `android/app/build.gradle` 與 `app.json` 的 `versionCode` 一致，任一不符皆 `exit 1`。

### `prebuild --clean` 遺失清單與自動化方式
1. `android/app/src/main/java/com/oriontv/audiovolume/`（`AudioVolumeModule.kt`、`AudioVolumePackage.kt`、`AgcController.kt`）：已建立逐字相同的 overlay 副本於 `xml/java/com/oriontv/audiovolume/`，由 `scripts/copy-config.sh` 複製還原。
2. `MainApplication.kt` 註冊 `AudioVolumePackage`（`import com.oriontv.audiovolume.AudioVolumePackage` 與 `getPackages()` 內 `packages.add(AudioVolumePackage())`）：由 `scripts/copy-config.sh` 冪等 patch（以 `import expo.modules.ReactNativeHostWrapper` 為 import anchor；`getPackages()` 同時支援兩種形狀——形狀 A 為 prebuild 裸產物的單行 `return PackageList(this).packages`〔保留原縮排展開為三行 `val packages` / `packages.add(AudioVolumePackage())` / `return packages`〕，形狀 B 為舊手工改過的 `val packages = PackageList(this).packages`〔在其後保留原縮排插入 `packages.add(AudioVolumePackage())`〕；若已含 `AudioVolumePackage` 則跳過，找不到 anchor 則報錯 `exit 1`，`awk` 單次處理確保不重複插入）。
3. `android/app/proguard-rules.pro` 自訂 keep 規則（`reanimated` + `expo-av` `VideoView`/`PlayerData` 反射）：已建立逐字相同的 overlay 副本於 `xml/proguard-rules.pro`，由 `scripts/copy-config.sh` 複製還原。
4. `versionCode` 17 原僅寫在 `android/app/build.gradle`：已於 `app.json` 的 `expo.android` 新增 `"versionCode": 17`，並由 `scripts/copy-config.sh` 比對 `build.gradle` 與 `app.json` 是否一致。
5. `xml/AndroidManifest.xml` 補回 `WAKE_LOCK`：`app.json` `expo.android.permissions` 已宣告 `android.permission.WAKE_LOCK`，但原本 `xml/AndroidManifest.xml` 缺漏，覆寫 prebuild manifest 時會遺失（v17 出貨 manifest 因此缺 `WAKE_LOCK`），現已補上 `<uses-permission android:name="android.permission.WAKE_LOCK"/>`。另註：prebuild 裸 manifest 另有一個 data-generated 的 `intent-filter` 其 action/category 遭雙重前綴（`android.intent.action.android.intent.action.VIEW`）已損壞，`xml/AndroidManifest.xml` 已有正確的 `oriontv` intent-filter 故不搬入；`usesCleartextTraffic` 與 `networkSecurityConfig` 裸產物亦缺少，仍靠 `xml/AndroidManifest.xml` 覆寫。
6. `android/app/build.gradle` 的 `hermesCommand` 佔位符：舊檔係手工改為 `linux64-bin`，`prebuild` 裸產物含 `%OS-BIN%`，在 aarch64 上 RN gradle plugin 無法辨識 OS 導致 `:app:createBundleReleaseJsAndAssets` 失敗；現由 `scripts/copy-config.sh` 冪等替換 `%OS-BIN%` → `linux64-bin` 並驗證結果不含 `%OS-BIN%` 且含 `sdks/hermesc/linux64-bin/hermesc`。

### 維護注意事項（含監督者 `expo prebuild --clean` 實測結果）
- **`versionCode` 遞增位置**：之後改版必須在 `app.json`（`expo.android.versionCode`）遞增；`android/app/build.gradle` 由 `expo prebuild` 產生，`scripts/copy-config.sh` 會核對兩邊一致。
- **`debug.keystore`（已實測確認）**：監督者實測 `prebuild` 重生的 `android/app/debug.keystore` 與原檔 md5 相同（`4d3dbe5438b4d52b2707d5c039d09afb`）、SHA-256 指紋 `FA:C6:17:45:...` 相同，確為 RN 模板標準 debug key，`prebuild` 後不需還原。改前備份 `~/oriontv-adfilter/backups/android-pre-copyconfig-fix-20261224.tar.gz` 仍保留作保險。
- **`MainActivity.kt`（已實測確認）**：監督者 diff 確認與 `prebuild` 裸產物逐字相同，確為模板預設、不需 overlay。
- **`settings.gradle` `rootProject.name`**：由 `app.json` 的 `name` 產生，`prebuild` 後由 `'OrionTV'` 變為 `'JOJO TV'`，僅專案名、無功能影響。
- **`android/app/build.gradle` `hermesCommand`**：`prebuild` 產出 `%OS-BIN%` 佔位符，RN gradle plugin 在 aarch64 上無法辨識 OS（錯誤：`OS not recognized. Please set project.react.hermesCommand...`），導致 `:app:createBundleReleaseJsAndAssets` 失敗（監督者實跑 `assembleRelease` 結果 `BUILD FAILED 3m22s`）；舊 `android/` 係手工改為 `linux64-bin`。現已由 `scripts/copy-config.sh` 自動替換並驗證。

### 驗證結果（監督者實測）
- 實跑 `expo prebuild --clean` + `yarn copy-config`（連跑兩次冪等，第二次 `MainApplication`/`hermesCommand` 皆 skip），落地檔齊全、無 `main/debug` 污染；重生 `android/` 與改前備份 diff 僅剩 `WAKE_LOCK` 補回、`settings.gradle` `rootProject.name`、`hermesCommand` 已自動修回 `linux64-bin`。
- Jest 290/291（唯一既有 `ThemedText` 快照）、`tsc` 34 既有 0 新增。
- `assembleRelease` `BUILD SUCCESSFUL 8m35s`（`armeabi-v7a` + `arm64-v8a`）；APK 66,300,094 bytes、`com.oriontv`、`versionCode 17`、`versionName 1.3.14`、簽名 SHA-256 `fac61745…` 與 v16/v17 相同；`aapt2` 確認 Manifest 含 `WAKE_LOCK`、`usesCleartextTraffic`、`networkSecurityConfig`，resources 含 `raw/certum_trusted_network_ca`、`raw/certum_trusted_root_ca`、`xml/network_security_config`。
- 版號不遞增理由：純路徑/自動化修正 + 補回 `app.json` 已宣告的 `WAKE_LOCK`，無功能變更；同版號 17 覆蓋 `JOJO-TV-v17.apk` 上傳 Drive「TV APK」與 `download/`（監督者執行）。
- 待真機驗證：覆蓋安裝後 ffzy Certum 鏈來源播放、廣告代理與 HTTP 來源不受影響（與 v17 清單第 4 項相同，本次重建未改變該行為）。

---

## v18（2026-12-24）三路 review 修復版 + SSL Trust anchor 真修 + 失效標籤時效

> 改前監督者已備份 v17（`~/oriontv-adfilter/backups/v17-tracked.patch` + `v17-untracked.tgz`）。agy 三批實作（Neon High）：A 播放/廣告/音量、B 列表/焦點/UI、C 健康/EPG/設定/copy-config/SSL；監督者 bump versionCode、親自複跑 Jest/tsc/ESLint、建置上傳。守則：未碰焦點鏈與虛擬化核心既有正確行為、廣告過濾預設關、自動更新維持關、同 debug keystore 簽名。

### SSL Trust anchor 真機未生效（優先，JOJO 真機診斷截圖）
- **症狀**：v17（含 Certum 補錨）真機仍 `SSLHandshakeException: Trust anchor for certification path not found`，主機 `vip.ffzy-online2.com`（非凡影視）與 `vip.dytt-video.com`（電影天堂 dyttzy）。JOJO 裝的是否 copy-config 修正後重建的同版號 v17 無法確認，v18 遞增版號消除疑慮。
- **查證**：ffzy host/CA 未換（Certum DV TLS G2 R39 → Certum Trusted Root cross → Certum Trusted Network，arm 驗證 ok、根路徑 403/502 為 CDN 節點差異）；dytt 為 Let's Encrypt YR2 → Root YR → ISRG Root X1 cross（arm ok）。`network_security_config.xml` 位置/語法/base-config trust-anchors（system+兩張 Certum PEM raw）正確，PEM 單證格式 Android 接受。根因研判：expo-av 14 資料源自建 `OkHttpClient.Builder().build()`（OkHttp 3.14.9），OkHttp chain cleaner 依 `TrustManager.getAcceptedIssuers()` 建鏈，部分舊 Android 機上盒未將 NSC 自訂 raw CA 納入 acceptedIssuers（且可能缺 ISRG Root X1），NSC 補錨因此未生效；RN JS fetch（廣告過濾/解析度抓清單）同理可能受影響。
- **修法（不做 trust-all、保留 hostname 驗證）**：新增 `CompositeTrustManager.kt`（xml overlay + android 同步）合併系統預設與 res/raw 三根（Certum Trusted Network、Certum Trusted Root、ISRG Root X1，後者自 arm 系統憑證庫複製並加入 NSC）；`checkServerTrusted` 先系統後自訂、皆失敗拋原例外，`getAcceptedIssuers` 回傳合併。接入 (a) `MainApplication.onCreate` 以 `OkHttpClientProvider.setOkHttpClientFactory` 設定 RN fetch client（保留預設 timeout/cookie/cache）；(b) expo-av `SharedCookiesDataSourceFactory.java` 以反射取得 CompositeTrustManager 並 `builder.sslSocketFactory(...)`（library module 無法編譯期依賴 :app，proguard 補 keep）。兩處 patch 均納入 `scripts/copy-config.sh` 冪等錨定；**`yarn install` 覆蓋 node_modules 後須重跑 `yarn copy-config`**。
- **暴風**：`p.bvvvvvvv7f.com` 回 404 為來源失效非 SSL，不修憑證。
- **真機驗證步驟**：覆蓋安裝 v18 後 (1) 選非凡影視播放，確認不再 SSLHandshakeException；(2) 選電影天堂（dytt）播放確認；(3) 設定頁錯誤診斷確認無新增 ffzy/dytt SSL 紀錄；(4) 量子/直播/HTTP 來源與廣告代理不受影響。若仍 SSL 失敗，請截設定頁診斷該筆（脫敏原始錯誤欄：主機+例外類型）回報。

### 選源面板四源判讀（JOJO 照片）與失效標籤
- 量子（可去廣告、608p、選中）：608p 為 `services/m3u8.ts` 實測抓第一集 master playlist 取最高 `RESOLUTION` height 組字串（如 1080x608），非 LunaTV 欄位；單碼率 media playlist 無 RESOLUTION 則無標示，邏輯正確。原解析度排序鍵只認 1080/720/480/360，608p 落 0 分低於 360p，v18 改數值解析（2160>1440>1080>720>608>540>480>360）。
- 非凡影視（可去廣告、失效）：即 ffzy，失效標籤來自播放失敗紀錄（見下），實際錯誤為 SSL（上節），v18 修 SSL 後應可播。
- 電影天堂資源（廣告難去除）：名稱關鍵字分類（`utils/sourceAdFilter.ts`），實驗 strip 開關預設關不變。
- 暴風資源（失效）：實際 404，來源失效。
- **失效標籤邏輯**：`detailStore.failedSources` 記憶體 Set，`init`（換片搜尋）清空、自動換源時 `markSourceAsFailed` 加入；非即時探測、非健康統計、不持久化。舊版成功後從未清除，同片工作階段手動選回已修復源播成功仍標失效且自動換源永遠排除。v18：平行記 `{failedAt, reason}`；持續播放達 5 秒成功門檻清除標記；10 分鐘內顯示紅字「失效」（自動換源跳過），逾時琥珀字「曾失敗」（自動換源排未失敗源之後可重新考慮）；手動選源永不阻擋。

### A 播放/廣告/音量（1–7）
1. AGC 閉迴路：含 MBC+Limiter 靜態模型模擬，採補償縮放 `appliedDelta/effectiveRatio`（反解軟拐點局部斜率）。模擬（standard 對白 -37→廣告 -18 dBFS）：300ms gain -7.08dB、1.5s 輸出 -15.01dB 0 過沖 0 振盪；波動廣告穩態抖動 0.18dB（v16 全量補償 1.17dB）；回對白 3–4s 回死區。靜音凍結上限 5s 後 1.2dB/s 緩升至 0；換集/換源 `onSourceChange()` 不瞬跳、低電平 2dB/s 回升、高音量立即取消回升。TS 與 Kotlin（xml/android 同步）一致。
2. 音效世代序號：native `AtomicLong commandSeq`，晚到舊序號回 stale 不建 Visualizer/HandlerThread；JS promise chain 序列化 apply/release，排隊被取代者略過；呼叫點忽略 stale。
3. playerStore 世代 guard（loadVideo/handleVideoError 每個 await 檢查）、setDetail 收藏查詢 try/catch 降級不半更新、換源同步清 `resolvedEpisodeUrl`；舊 Video 回呼 URI/attempt 比對（不解除 watchdog、不誤記健康、不蓋錯誤畫面）；LivePlayer 世代 ref + 有限重連（3 次、1/2/4s 退避、換台重置）。
4. m3u8AdFilter：跨區塊 KEY/MAP 繼承補寫；Rule1 雙邊鄰居皆 ≥120s；duration 未知不刪；Rule4 納入 BYTERANGE；strip 一併刪 DISCONTINUITY-SEQUENCE；master 子清單併發 4、visited 防循環、字幕 MEDIA 不處理；isM3u8Url 只看 path；fetch 上限 4MB。註：RN fetch 多無 stream reader 時走 Content-Length 預檢 + text 大小檢查，無法中途斷 TCP。
5. adFilterService：get sliding TTL + LRU、播放中清單 pin（起播釘、換集/換源/fallback/reset 解）、fallback 保留位置、逾時晚到不 register 且回滾、retry 指數退避（200→400ms 上限 1000ms、2 次）。
6. playbackError：未截斷字串分類、cause 遞迴深度 8 + seen 防循環、HTTP subType 細分（401/403/404/429/4xx/5xx，保留原 type 相容）、脫敏擴充簽章參數名單與 Authorization/Cookie 遮罩。
7. Watchdog：暫停延後重排、seek 重置 baseline、seek 存檔快照（換集/換源放棄寫入）、錯誤頁換源 skipHealthFailure 不污染統計、play effect 不因 title reset。

### B 列表/焦點/UI（8–13）
8. 手機啟用 windowing（TV 路徑不變）；StyledButton styles 模組層常數；detail 超 30 集分組 + 選集按鈕 memo。
9. loading/error 焦點：contentTarget 指重試/前往設定按鈕、firstCardHandle 清除、error 重試接焦點、初始焦點給 active chip、同項重按 error/empty 重試、未設定伺服器顯示設定提示不無限轉圈。
10. 返回還原 pending 待 append 重試（上限 8 次/5 秒）、捲動清除以可達性判定、computeRenderWindow focusedRow 擴張上限 16 列 + 測試。
11. 直播 getItemLayout/initialScrollIndex、preferred focus 首次後解除、EPG TTL 刷新/失敗退避重試（30s→300s、6 次）/手機直式觸發、同 URL 頻道 id 唯一、group 改 Map 防 __proto__。
12. PlayerControls selector + progress 獨立 memo 元件 + MediaButton memo；VideoCard 長按旗標清除、meta 固定高度；chips/TopNav memo 穩定 callback；selectedTag 單一真相；detail 切源清 playRecord。
13. loadMore 守衛狀態機重置、dedup key 納入 poster/id、海報預抓依視窗尾端 index 修正、cache key 納入 apiBaseUrl。

### C 健康/EPG/設定/copy-config（14–17）
14. detail 預設來源跟隨健康排序 + `isDetailUserSelected`（手動選不被覆寫）；watchdog 記失敗（attempt 去重）、手動換源不記、成功持續 5 秒門檻；重置 epoch 檢查（等在途寫入落盤再刪）、未來時間戳 clamp now+5 分鐘；解析度數值排序含 2160/1440/540/608。
15. 設定寫入 FIFO 序列化佇列、get/parse 失敗 save 中止不洗預設；fetchServerConfig generation 守衛；空 URL 不補 https://；**remoteInputEnabled 預設統一為關**（原 storage 預設 true、settingsStore 初始 false，新裝載入後會自動啟動無認證 LAN HTTP 服務，安全保守改預設關，設定頁可手動開啟持久化；已開啟的使用者設定不受影響）；移除 SpaceMono 字體閘門（全專案未使用）；主要畫面全 store 訂閱改原子 selector。
16. m3u fetch 15s 逾時 + 10MB 上限、頻道名逗號解析（引號外第一逗號）；EPG inFlight 覆蓋集合併、快取逐筆驗證、30MB 上限、channel 掃描止於首個 programme。EPG 效能：既有實測解析 46–50ms、async lag 6–7ms；修後 arm Node 模擬 18.13MB/50k 節目：同步解析平均 31.44ms、async 平均 56.38ms、最大 lag 平均 2.75ms（非 Hermes 真機，絕對值僅供方向參考）。
17. copy-config：mktemp+mv 原子寫、拒 symlink dst、錨定/驗證只匹配非註解行、半套狀態逐項修復冪等、`COPY_CONFIG_ROOT` 測試隔離；新增 copyConfig 測試 4 項。

### 驗收（監督者親自複跑）
- Jest 365/366（35/36 suites，唯一既有 ThemedText 快照；v17 基線 290/291，淨增 +75 通過測試）。
- tsc 34 既有 0 新增；ESLint 改動檔 0 errors。
- copy-config 連跑兩次 OK 冪等、versionCode=18 一致。
- APK 資訊與上傳見本節末監督者補記。

### 待真機驗證（v18）
1. SSL：非凡（ffzy）與電影天堂（dytt）可播、不再 Trust anchor；量子/直播/HTTP/廣告代理不受影響。
2. AGC：廣告突入壓低無泵浦、回對白 2–4s 恢復、長靜音/換集增益不卡低檔；logcat AudioVolumeModule gain 曲線。
3. 失效標籤：失敗源 10 分鐘內「失效」、逾時「曾失敗」、手動選回播成功 5 秒後標記清除。
4. 焦點：error/空狀態重試鈕接焦點、active chip 初始焦點、直播清單首次焦點不反覆搶、返回還原。
5. remoteInputEnabled：新裝預設關；已開啟者設定保留、設定頁可開關。
6. 手機列表 windowing 快速滑動、detail 多集分組、PlayerControls 進度更新不卡。
- **APK 資訊（監督者補）**：Gradle assembleRelease BUILD SUCCESSFUL 7m10s。APK JOJO-TV-v18.apk 66,330,677 bytes、com.oriontv、versionCode 18、versionName 1.3.14、簽名 SHA-256 fac61745… 與 v17 相同；Manifest 含 WAKE_LOCK/usesCleartextTraffic/networkSecurityConfig，resources 含 raw/certum_trusted_network_ca、raw/certum_trusted_root_ca、raw/isrg_root_x1、xml/network_security_config。已上傳 gdrive「TV APK」（rclone 清單大小相符）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v18.apk（HEAD 200、Content-Length 相符）。

## v19（2026-12-24 緊急修復 v18 真機迴歸）
- 設定頁：焦點移動主動 scrollTo section、儲存鈕無變更也可聚焦；頂欄 active 只底線+綠字、focused 才綠底，移除本地 isFocused 殘留高亮（TvTopNav/StyledButton 信任 Pressable focused）。
- ffzy SSL：CompositeTrustManager 改 extends X509TrustManagerExtensions（host 版 checkServerTrusted，系統先、自訂後，皆失敗拋原例外，不 trust-all）；診斷可見化（TrustDiagnosticsSection + ffzy TLS 自檢 + AudioVolumeModule.getTrustDiagnostics bridge）。
- 電影天堂實驗模式移除：刪 DISCONTINUITY 標記在 ExoPlayer 卡頓、實驗失敗；舊設定開啟者升級強制關閉。
- seek：累加基準（lastSeekTarget）+ seek 前 getStatusAsync 取即時位置；本機代理 URL normalize 忽略 query，避免 status guard 凍結位置。
- versionCode 19。

## v20（2026-12-24 設定頁捲動＋seek 修復）
- 設定頁 TV 改原生 ScrollView：v19 scrollToSection 呼叫 KeyboardAwareScrollView 不存在的 scrollTo 被 optional chaining 靜默吃掉；scrollToSection 雙路徑（scrollTo/scrollToPosition）、tvContainer flex:1 改 flexGrow:1、儲存鈕聚焦捲到底。
- seek：控制列加 -30秒鈕（原只有 +30）、專用 fastForward/rewind 遙控鍵控制列顯示時也可 seek、HLS durationMillis 未知時相對 seek 不再靜默放棄、canSeek 放寬為 isLoaded。
- 回退版：v17 程式碼＋versionCode 21（JOJO-TV-rollback-v17code.apk），因 Android 不允許低 versionCode 覆蓋安裝，以高版號包裝舊程式碼達成不丟設定回退。
- 驗收：Jest 369/370（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors、assembleRelease 成功 versionCode 20 同簽名。

## v22（2026-12-25）ffzy TLS 診斷真化、Watchdog 自動換源、估算時長與 Seek 回饋

> 本輪僅修改程式碼、測試與文件；未建置 APK、未上傳、未改 `versionCode`（維持 `20`，由監督者 bump 到 `22`）、未 commit、未碰憑證/keystore/`.env`。設定頁捲動（v20 原生 `ScrollView`）與焦點鏈／列表虛擬化核心未更動。

### A. ffzy TLS 自檢時序修復、TM 計數觀測與原生自檢
- **根因**：
  1. `TrustDiagnosticsSection` 原本並行呼叫 `getTrustDiagnostics()` 與 `selfCheckFfzyTls()`，診斷字串在網路自檢完成前即已讀取，導致 `lastFailure=none` 無法證明 `CompositeTrustManager` 是否被呼叫。
  2. `CompositeTrustManager` 的 2-arg `checkServerTrusted(chain, authType)` 完全未記錄失敗或呼叫；extended 3-arg 版亦無呼叫／系統失敗／自訂成功／皆失敗計數，且 `custom.checkServerTrusted` 拋出的例外被吞掉未記錄。
  3. 缺少獨立於 RN JS `fetch` 的原生 TLS 自檢，無法區分「RN fetch 路徑壞」vs「CompositeTrustManager 本身壞」vs「網路／TLS 參數壞」。
- **查證**：`node_modules/expo-av/android/src/main/java/expo/modules/av/player/datasource/SharedCookiesDataSourceFactory.java` 已實際存在反射 patch（`CompositeTrustManager.getOrCreate` / `createSslSocketFactory` / `builder.sslSocketFactory`），與 `scripts/copy-config.sh` 冪等邏輯一致。
- **修法（不做 trust-all、不繞 hostname 驗證）**：
  - `xml/java/com/oriontv/network/CompositeTrustManager.kt`（已透過 `scripts/copy-config.sh` 同步至 `android/`）：
    - 以 `AtomicInteger` 新增 `calls`（含 `2a` / `s` / `e` / `x` 分項）、`sysFail`、`customOk`、`bothFail`，以及 `lastHost`、`lastSrc`、`lastOk`、`lastCustomErr`（不再吞掉自訂 TM 失敗原因），全部併入 `getDiagnostics()` 並保留既有欄位。
    - 覆蓋 2-arg、`Socket`、`SSLEngine` 與 Android `X509TrustManagerExtensions` 3-arg（`(X509Certificate[], String, String) -> List<X509Certificate>`）四個入口，統一經由 `toX509Array` 安全轉換與 `checkServerTrustedInternal` 紀錄；`Socket` 額外 fallback 讀 `SSLSocket.handshakeSession?.peerHost`。
  - `xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt`（已同步至 `android/`）：
    - 新增 `@ReactMethod fun selfCheckFfzyTlsNative(promise: Promise)`：於背景執行緒 `FfzyTlsSelfCheck` 使用 `HttpsURLConnection` + `CompositeTrustManager` 連線 `https://vip.ffzy-online2.com/`（8s connect/read timeout、不關閉 hostname 驗證、不自動跟轉址），回傳 `TLS OK (HTTP <code>)` 或含 cause chain（上限深度 6、identity 去環）的 `TLS 失敗 (...)`。
  - `services/trustDiagnostics.ts`：新增 `selfCheckFfzyTlsNative()` 與 `runTrustDiagnosticsSuite()`（先並行跑完 JS fetch 與原生自檢，**兩者皆結束後**才呼叫 `getTrustDiagnostics()`）。
  - `components/settings/TrustDiagnosticsSection.tsx`：改用 `runTrustDiagnosticsSuite()`，同步顯示最新診斷字串、「JS fetch 自檢」與「原生 TLS 自檢」（維持非聚焦、`accessible={false}`）。

### B. 播放卡住：Watchdog 自動換源、啟動 buffering 防誤解鎖與診斷增強
- **根因**：
  1. `app/play.tsx` 的 watchdog 在 `play` 階段逾時後直接呼叫 `setPlaybackError` 顯示錯誤頁，未在原 URL 逾時後自動切換下一個來源。
  2. `evaluatePlaybackStatus` 原本見到 `isPlaying: true`（未排除 `isBuffering: true`）即永久解除 watchdog，若 ExoPlayer 卡在啟動 buffering（position=0）會失去保護。
  3. 播放錯誤診斷未記錄耗時（`elapsedMs`）與結構化 `errorType`，`watchdogFallbackToOriginal` 亦未同步寫入 `AppErrorLogManager`。
- **修法**：
  - `utils/playbackWatchdog.ts`：
    - `WatchdogStatusSample` 新增可選 `isBuffering?: boolean`；`evaluatePlaybackStatus` 僅在 `status.isPlaying && !status.isBuffering && !status.isSeeking` 時解除 watchdog（或實際 position 推進超過 baseline）。
    - 新增純函式 `shouldAutoSwitchOnWatchdogTimeout()`，僅在 `stage === "play"` 且有 `detail`、`failedUrl` 且 `autoSourceSwitchCount < MAX_AUTO_SOURCE_SWITCHES (5)` 時觸發自動換源。
  - `app/play.tsx`：`onAction` 收到 `show_error` 時先判斷 `shouldAutoSwitchOnWatchdogTimeout`，可換源時呼叫 `store.handleVideoError("network", failedUrl, "watchdog_timeout", ...)`（沿用 `MAX_AUTO_SOURCE_SWITCHES = 5` 與失效標記），無備援或達上限才顯示錯誤頁（重試／換源／返回）。Back 鍵在 loading／resolving／error 仍立即退出。
  - `services/storage.ts`、`utils/errorLog.ts`、`stores/playerStore.ts`、`app/settings.tsx`：新增可選 `elapsedMs`、`errorType`、`source`（脫敏保留既有規則，不記完整 URL query/token），於 `detail`、`fallback`、`watchdog_timeout`、`video_error` 寫入並在設定頁 TV / 手機診斷區顯示。

### C. Seek 無反應回饋與 HLS 時長估算
- **根因**：
  1. `m3u8AdFilter` 雖已計算 `keptDuration`，但未傳給 `playerStore`；且 `processPlaylistRecursive` 在多變體 master playlist 會將各變體時長相加（雙倍／多倍）。
  2. 廣告過濾預設關閉，非過濾 HLS 來源在原生 `durationMillis` 為 0 時完全沒有時長估算來源。
  3. `playerStore.seek` 在 `!status?.isLoaded` 時靜默 `return`；`setPositionAsync` 拋錯時未 `return` 仍繼續寫入假 `isSeeking`/`lastSeekTargetMs`；`PlayerControls` 與 `SeekingBar` 在 `durationMillis` 未知時僅顯示 `00:00` 與進度條 0。
- **修法**：
  - `services/m3u8AdFilter.ts`：保留既有 `stats.keptDuration` 加總契約（相容既有測試），新增 `estimatedDurationSec`（取各非直播變體最大值，避免 master 多變體重複相加）；`services/adFilterService.ts` 透傳 `estimatedDurationSec`。
  - `services/m3u8.ts`：新增純函式 `parseVodDurationFromM3u8`（僅對含 `#EXT-X-ENDLIST` 或 `PLAYLIST-TYPE:VOD` 的清單加總 `#EXTINF:`，直播回 `null`）、`extractFirstVariantUrl` 與帶快取／4s 逾時的 `getDurationFromM3U8`（最多跟一層 master→首個變體）。
  - `utils/playbackHelpers.ts`：新增 `resolveEffectiveDurationMillis(durationMillis, estimatedDurationMillis)`（原生實測優先、估算次之）。
  - `stores/playerStore.ts`：新增 `estimatedDurationMillis`（重置時歸零）；過濾路徑優先採 `result.estimatedDurationSec`，非過濾或未取得時於背景非阻塞呼叫 `getDurationFromM3U8`（以 `playbackAttemptId` 去舊）；`handlePlaybackStatusUpdate` 與 `seek` 皆採 `resolveEffectiveDurationMillis`；`seek` 在 `!status?.isLoaded` 或缺 `setPositionAsync` 時 Toast 提示（不靜默 return），`setPositionAsync` 失敗時 Toast 提示（繁中）並立即 `return` 不汙染狀態；連估算時長都沒有時顯示目標時間 Toast（`快轉至 HH:MM:SS` / `快退至 HH:MM:SS`）。
  - `components/PlayerControls.tsx`、`components/SeekingBar.tsx`：套用 `estimatedDurationMillis` 與 `lastSeekTargetMs`，估算時長加 `~` 前綴（例 `00:30 / ~45:00`），皆未知時顯示目標時間與 `--:--`（例 `00:30 / --:--`），`SeekingBar` 改用原子 selector 並 clamp `seekPosition` 至 `[0, 1]`。
  - **遙控呼叫鏈確認**：控制列隱藏時 `useTVRemoteHandler` 轉送 `left`/`right`/`longLeft`/`longRight`/`fastForward`/`rewind` → `seek(±20000)`；控制列顯示時 `left`/`right` 保留焦點導覽，`-30秒` / `+30秒` 按鈕呼叫 `seek(±30000)`，`fastForward`/`rewind` 實體鍵呼叫 `seek(±20000)`，兩種狀態皆已接通。

### 驗證結果
- `scripts/copy-config.sh` 連跑兩次 OK 冪等（`SharedCookiesDataSourceFactory.java(skip)`、`versionCode=20` 一致）；`xml/` 與 `android/` 的 `CompositeTrustManager.kt`、`AudioVolumeModule.kt` `diff` 一致。
- Jest 完整套件：**382 / 383 passed**（37 / 38 suites；唯一失敗為既有 `ThemedText-test.tsx` 快照 `#11181C` vs `#ECEDEE`；較 v20 基線 369/370 新增 +13 測試全過）。
- TypeScript（`tsc --noEmit`）：**34 個既有錯誤，0 新增**。
- ESLint（改動與新增檔）：**0 errors**（僅既有測試檔 `jest.mock` 後方的 `import/first` warnings；`m3u8AdFilter.ts` / `adFilterService.ts` / `playerStore.ts` / `m3u8.test.ts` 0 warnings）。

### 待真機驗證清單（v22）
1. **ffzy TLS 診斷**：進設定頁等待數秒後檢視三行：對照「JS fetch 自檢」與「原生 TLS 自檢」結果，以及 `calls(2a/s/e/x)`、`lastHost`、`sysFail`、`customOk`、`bothFail`、`lastFailure`、`lastCustomErr`，判定實際失敗層級。
2. **Watchdog 自動換源**：播放卡住或慢源時，確認先退回原 URL（若有開廣告過濾），再逾時後自動換下一來源（最多 5 次），全失敗出現錯誤頁且 Back 在任何 loading／錯誤狀態都能直接退出。
3. **診斷紀錄欄位**：觸發逾時／fallback／錯誤後進設定頁，確認顯示來源、階段、錯誤類型、耗時與脫敏主機（不含 query/token）。
4. **估算時長與 Seek 回饋**：分別測試開啟與關閉廣告過濾下的 HLS 影片，確認時長顯示（`~HH:MM:SS` 或實測 `HH:MM:SS`）、進度條隨播放與 seek 立即跳動；載入未完成時按快轉／快退是否彈出 Toast；控制列隱藏（左右／長按／媒體鍵）與顯示（`-30秒`／`+30秒`／媒體鍵）兩種狀態皆可正常 seek。
5. **不迴歸檢查**：設定頁 TV 仍可捲到底並聚焦儲存鈕、焦點鏈正常、廣告過濾預設關閉。
6. **未驗證項（本機未編譯 Android）**：Kotlin 改動（`CompositeTrustManager.kt`、`AudioVolumeModule.kt`）未在本機跑 Gradle/kotlinc 編譯，需監督者建置 APK 時確認編譯通過。
- **APK 資訊（監督者補）**：agy Helium High 實作、監督者 bump versionCode 22 + 版號標籤、親自複跑 Jest 382/383（唯一既有 ThemedText 快照；版號斷言測試已同步 v22）、tsc 34 既有 0 新增、copy-config 連跑兩次冪等 versionCode=22；Gradle assembleRelease BUILD SUCCESSFUL 6m29s（Kotlin 編譯通過）。APK JOJO-TV-v22.apk 66,340,379 bytes、com.oriontv、versionCode 22、簽名 SHA-256 fac61745… 同前；已上傳 gdrive「TV APK」（rclone 清單大小相符）+ download/ Tailscale（HEAD 200）。GitHub commit a0c9df95（25 檔，去敏排除 workflow）。備份 jojo-tv-v22.patch（+untracked tgz）。

---

## v23（2026-12-25）播放中快轉誤判「影片載入中」根因修復（Android `status.uri` path-only）與原生狀態保底

> 本輪僅修改程式碼、測試與文件；**未建置 APK、未上傳、未 bump `versionCode`（由監督者 bump 到 `23`）、未 commit**、未碰憑證/keystore/`.env`。焦點鏈、列表虛擬化核心、廣告過濾預設關、自動更新關均未更動。

### 根因
1. **主要根因（100% 確定）：`expo-av` Android 的 `status.uri` 只含 path，不含 scheme/host/query**
   - `node_modules/expo-av/android/src/main/java/expo/modules/av/player/PlayerData.java:441` 固定寫入 `map.putString(STATUS_URI_KEY_PATH, mUri.getPath())`（如 `/2026/ep1.m3u8` 或 `/adfilter/1-ab/deadbeef.m3u8`）；iOS（`EXAVPlayerData.m:484`）才回傳完整 `[_url absoluteString]`。
   - v18 起四處直接使用 `normalizePlayableUri(status.uri) !== normalizePlayableUri(activePlayableUrl)` 做全字串比對，v19 僅針對 `127.0.0.1` 去 query，仍無法匹配 path-only 與完整 URL。
   - 後果（Android 全部播放來源與本機廣告過濾代理皆受影響）：
     - `stores/playerStore.ts` `handlePlaybackStatusUpdate` 丟棄所有 `isLoaded: true` 狀態更新，`store.status` 永遠凍結在 `null` / 未載入（畫面卻因 `onReadyForDisplay` 不帶 `status.uri` 而正常播放，形成「片頭播放中卻誤判未載入」）。
     - `hooks/useVideoHandlers.ts` `onLoad` 提前 `return`，跳過 `applyAudioVolumeMode` 重套、續播初始 seek、`playAsync()` 與清除 `isLoading`。
     - `app/play.tsx` 的 `hasStartedPlayback` 狀態同步與 watchdog `onPlaybackStatus` 亦被同一比對擋掉。
2. **次要根因：控制操作與顯示層過度依賴可能過期的 `store.status?.isLoaded`**
   - `playerStore.seek()` 與 `togglePlayPause()` 開頭只看 `status?.isLoaded`，未先以 `getStatusAsync()` 向原生播放器查證。
   - `PlayerControls`（時間文字與 `-30秒`/`+30秒` 的 `canSeek`）與 `SeekingBar` 在 `status?.isLoaded` 為 `false` 時直接鎖住／隱藏，無法呈現已取得的 `estimatedDurationMillis` 或原生 seek 成功的目標時間。
3. **其餘 guard 核查**：
   - `isResolvingAdFilter`（`_resolveEpisodeUrl` 有 `finally` + 總逾時 + `_adFilterRequestId` 保護）與 `_isSwitchingEpisode`（`playEpisode` 有 `try/finally`）不會永久卡住。
   - `meta.attemptId` 世代保護保留，防止舊集數/舊來源串話。

### 修法
1. **`utils/playbackHelpers.ts`**：新增純函式 `isPlaybackStatusUriMatch(statusUri, expectedUrl)`（保留原 `normalizePlayableUri` 契約）：
   - `statusUri` 為正規化後完全相同（含本機代理去 query）→ 放行。
   - `statusUri` 以 `/` 開頭（Android `mUri.getPath()` path-only 格式）→ 比對兩邊解碼後的 pathname（含 `file:///` 支援），既放行 Android 正常狀態（遠端與本機廣告代理皆適用），仍攔截舊集數／舊清單路徑。
   - `statusUri` 為完整 URL（iOS／自訂來源）→ 比對不分大小寫之 origin 與解碼後 path（容許 query／fragment／編碼差異，仍攔截不同 host 或不同路徑的舊來源／舊集數）。
2. **統一四處 `status.uri` 比對改用 `isPlaybackStatusUriMatch`**：
   - `stores/playerStore.ts`（`handlePlaybackStatusUpdate` 的 `meta.expectedUri` 與 `newStatus.uri`，以及 `handleVideoError` 的 `options.expectedUrl`；移除未使用的 `normalizePlayableUri` import）。
   - `hooks/useVideoHandlers.ts`（`onLoad` 的 `status.uri` 檢查，恢復 Android `applyAudioVolumeMode`、續播 seek、`playAsync()` 與清除 loading）。
   - `app/play.tsx`（`hasStartedPlayback` 狀態同步與 watchdog `onPlaybackStatus`）。
3. **`stores/playerStore.ts` `seek()` 與 `togglePlayPause()` 原生保底**：
   - `seek()`：新增 file-private helpers（`isPlaybackStatusUsable`、`getStatusPositionMillis`、`getStatusDurationMillis`）。移除開頭對 `store.status?.isLoaded` 的硬擋；非連續 seek 時先 `getStatusAsync()` 問原生播放器，原生回報 `isLoaded`、`isPlaying` 或 `positionMillis > 0` 任一成立即視為可 seek，並以原生 position/duration（無則 fallback `estimatedDurationMillis`）計算目標呼叫 `setPositionAsync`。
   - `await getStatusAsync()` 返回後檢查 `playbackAttemptId` 防止跨集誤 seek。
   - 只有 store 與原生皆未載入（且無 `isPlaying`、無 `positionMillis > 0`）才 Toast「影片載入中，暫無法快轉/快退」。
   - `setPositionAsync` 失敗維持 Toast「快轉/快退失敗」並立即 `return` 不寫入任何假狀態；成功且原生 `isLoaded: true`、同世代/無錯誤/URI 相符時同步回寫 `status` 修復凍結（原生 `isLoaded: false` 時不偽造 `status.isLoaded: true`）；保留 v19 連續 seek 累加與 v22 估算時長／無時長目標時間 Toast 行為。
   - `togglePlayPause()`：store 未載入時先 `getStatusAsync()`（含 `playbackAttemptId` guard），原生播放中可正確呼叫 `pauseAsync()`、暫停中可呼叫 `playAsync()`。
4. **`components/PlayerControls.tsx`、`components/SeekingBar.tsx`**：
   - `PlayerProgressSection`：在 `isSeeking` 或 `durationMillis > 0`（如估算時長 `~HH:MM:SS`）時亦顯示目標時間／時長，不再硬寫 `00:00 / --:--`。
   - `PlayerControls` `canSeek`（原始 boolean selector，Zustand v5 穩定）：`status?.isLoaded`、`isSeeking`、`estimatedDurationMillis > 0`，或已完成載入/解析且無錯誤並有 `resolvedEpisodeUrl` 時允許操作 `-30秒`/`+30秒`（點擊後仍由 `seek()` 經原生狀態確認）。
   - `SeekingBar`：改僅以 `if (!isSeeking) return null` 控管顯示（`isSeeking` 僅在 `setPositionAsync` 成功後才設為 `true`）。

### 新增單元測試
- `utils/__tests__/playbackHelpers.test.ts`：`isPlaybackStatusUriMatch` 涵蓋 Android path-only（遠端與本機廣告代理）、percent-encoding、iOS 同 origin 不同 query、跨集/跨 host/空值攔截。
- `stores/__tests__/playerStore.test.ts`：
  - Android path-only `status.uri`（遠端與廣告代理）不再凍結 `handlePlaybackStatusUpdate`，且舊集數 path 仍被攔截。
  - `store.status` 為 `null` 時原生 `getStatusAsync()` 回報 `isLoaded: true` 可成功 `seek()` 並回寫 `status`。
  - `store.status` 為 `null` 時原生回報 `{ isLoaded: false, isPlaying: true, positionMillis: 10000 }` 仍可 `seek()`（不偽造 `status.isLoaded: true`），且連續第二次 `seek()` 正確累加。
  - 僅在 store 與原生皆未載入且無 position/isPlaying 時才 Toast「影片載入中」。
  - `getStatusAsync()` 期間切換 `playbackAttemptId` 時中止 seek 不誤跳新集。
  - `togglePlayPause()` 在 store 未載入但原生播放中/暫停中可正常暫停/播放，原生亦未載入時為 no-op。

### 驗證結果
- Jest 完整套件：**390 / 391 passed**（37 / 38 suites；唯一失敗為既有 `components/__tests__/ThemedText-test.tsx` 快照 `#11181C` vs `#ECEDEE`；較 v22 基線 382/383 新增 +8 測試全過）。
- TypeScript（`tsc --noEmit`）：**34 個既有錯誤，0 新增**。
- ESLint（全部 8 個改動檔）：**0 errors**（僅 `stores/__tests__/playerStore.test.ts` 既有 11 個 `jest.mock` 後的 `import/first` warnings，其餘 7 檔 0 warnings）。

### 待真機驗證清單（v23）
1. 影片剛進片頭／播放中按快轉／快退（控制列隱藏左右／長按／媒體鍵，以及顯示時 `-30秒`/`+30秒`），確認不再跳「影片載入中」且立即 seek 成功。
2. 播放中進度條與時間文字正常隨播放推進並顯示實測或 `~` 估算時長（不再卡 `00:00 / --:--`）。
3. 播放中按 `playPause` 或控制列播放/暫停鈕可正常暫停與恢復；連續快轉可累加。
4. `onLoad` 恢復執行後，確認續播初始位置 seek 與 `AudioVolume` 模式在 `onLoad` 正常生效、廣告過濾開啟與關閉兩種路徑皆正常。
5. 換集／換源確認無舊集數進度串話。
6. **未驗證項**：本輪未建置 APK，需由監督者 bump `versionCode` 至 `23` 後建置並上機實測。

### 設定頁 TV 捲動與焦點鏈修復（v23 補）
- **根因**：
  1. `app/settings.tsx` 舊註解區塊內殘留 3 行未註解的 `scrollToSection("remote")` / `scrollToSection("api")` / `scrollToSection("livestream")`，導致每次 re-render（包含 `setNavHandles`、非同步載入診斷、`setCurrentSection`、`setHasChanges`）都直接觸發 `ScrollView.scrollTo`，干擾捲動位置並蓋掉 `scrollSettingsToEnd()`。
  2. 全頁僅 `AdFilterSection` 有 `nextFocusUp` 與 ref；其餘 section（`SourceHealthSection` 的開關與「重置統計」、`AudioVolumeSection`、`RemoteInputSection`、`APIConfigSection`、`LiveStreamSection`、`UpdateSection`）、診斷卡「清除診斷」與「儲存設定」皆缺少明確 `nextFocusUp` / `nextFocusDown` 鏈。`SourceHealthSection`（最多 10 筆統計）與非同步長高的 `TrustDiagnosticsSection` / `diagCard` 會讓 Android TV 原生幾何搜尋斷鏈，無法一路往下到達儲存鈕。
  3. `UpdateSection`、`SourceHealthSection`「重置統計」、`diagCard`「清除診斷」以及 `APIConfigSection` / `LiveStreamSection` 內層 `TextInput` 未接 `scrollToSection`；`sectionOffsetsRef` 未計入 `tvContentWidth` 相對 `tvContainer` 的 `contentOffsetY`，且診斷區塊非同步長高時不會重新校正已聚焦的「儲存設定」/「清除診斷」捲動位置。
- **修法**：
  - 新增純函式模組 `utils/settingsFocus.ts`（`buildSettingsFocusOrder`、`buildSettingsFocusLinks`、`computeSettingsScrollTarget`），以單一有序清單串起所有可聚焦停靠點：`TvTopNav` ↔ `adfilter` ↔ `sourceHealth` ↔ `sourceHealthReset` ↔ `audioVolume` ↔ `remote` ↔ `api` ↔ `livestream` ↔ `update` ↔（有診斷時 `diagClear`）↔ `save`（底部 `nextFocusDown` 自鎖）。
  - 移除 `app/settings.tsx` 舊註解區塊內 3 行殘留的 render-body `scrollToSection(...)` 呼叫，改以 `useNodeHandles<SettingsFocusStopKey>()`（零 inline ref callback）與 `AudioVolumeSection` `onEntryHandleChange` 接線。
  - 各設定 section 元件補齊可選 `nextFocusUp`/`nextFocusDown`/`onRegisterRef`（及 `SourceHealthSection` 的 `onFocusReset`/`onRegisterResetRef`、`UpdateSection` 的 `onFocus`）；`APIConfigSection`/`LiveStreamSection` TV `TextInput` 同步轉發 `nextFocusUp`/`nextFocusDown` 並於聚焦時捲入可視區。
  - 補齊 `tvContentWidth`、`TrustDiagnosticsSection` 與 `diagCard` 的 `onLayout` 量測：計算 `contentOffsetY + sectionY + subOffsetY - 24`；當診斷區塊非同步長高且當前焦點在 `save` 或 `diagnostics` 時自動重新捲動校正；TV `ScrollView` 明確 `scrollEnabled={true}`；手機版 `renderMobileSettingsContent()` 與 `KeyboardAwareScrollView` 維持不動。
- **回歸測試**：新增 `utils/__tests__/settingsFocus.test.ts`（驗證純函式雙向鏈表、缺 handle 跳過、捲動目標計算，以及靜態檢查無殘留 render-body `scrollToSection`、所有 section/診斷/儲存鈕接線完整、唯一 `hasTVPreferredFocus`）。
- **真機待驗證**：覆蓋安裝後於 Android TV 設定頁從頂欄一路按 ↓ 到「儲存設定」（含「重置統計」「檢查更新」「清除診斷」有/無紀錄兩種情境）再按 ↑ 一路回到頂欄「設定」，確認每次聚焦都精確捲入可視範圍、儲存鈕捲到底且診斷文字非同步載入後不遮擋；另確認手機版設定捲動無迴歸。
- **APK 資訊（監督者補）**：agy Helium High 實作 seek 與設定頁焦點鏈兩批、監督者審 diff 並親自複跑 Jest 396/397（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors、copy-config 連跑兩次冪等 versionCode=23；Gradle assembleRelease BUILD SUCCESSFUL 4m42s。APK JOJO-TV-v23.apk 66,342,353 bytes、com.oriontv、versionCode 23、versionName 1.3.14、簽名 SHA-256 fac61745… 同前；已上傳 gdrive「TV APK」（rclone 清單大小相符）+ download/ Tailscale http://<tailscale-ip>:8096/JOJO-TV-v23.apk（HEAD 200）。備份 jojo-tv-v23.patch。

---

## v24（2026-12-25）廣告過濾 Rule 4/5、設定頁「最近結果」摘要與 StyledButton disabled 焦點修正

- **來源**：外部 AI 提供 `jojo-tv-v24.patch`（32,122 bytes，sha256 `ff8226fe316984d916096d592213271744a979441569e1fa4dc049173b912283`），經 Google Drive「TV APK」交付並由監督者審查後套用。
- **不迴歸原則**：v23 真機已確認 seek 與設定頁捲動正常，本版未改動焦點鏈、seek 邏輯、設定頁捲動架構、廣告過濾預設關與自動更新關。

### 內容摘要（12 檔）
1. **廣告過濾 Rule 4 query 正規化（`services/m3u8AdFilter.ts`、`services/__tests__/m3u8AdFilter.test.ts`）**：
   - 新增 `segmentIdentityKey(url)` 忽略 query string / fragment（保留 `BYTERANGE` 偏移識別與完整播放 URL），使帶有不同簽名/時間戳參數的重複廣告段也能於 Rule 3/4 命中。
2. **廣告過濾 Rule 5 ad-path 偵測（`services/m3u8AdFilter.ts`、`services/__tests__/m3u8AdFilter.test.ts`）**：
   - 新增 `hasAdPathToken(url)`，僅比對 URL path（不含 host/query）中獨立廣告關鍵字（`adjump`、`advert`、`advertisement`、`guanggao`、`ad`、`ads`）。
   - 於短 discontinuity 區塊（`<= 60s`）中超過半數切片命中，且整份清單命中比例 `< 20%` 時移除，避免 `upload`/`download`/`blade`/`broadcast` 等詞或目錄本身含 `/ad/` 的正片誤刪。
3. **設定頁「最近結果」摘要（`services/adFilterService.ts`、`hooks/useVideoHandlers.ts`、`components/settings/AdFilterSection.tsx`、`components/settings/__tests__/AdFilterSection.test.tsx`）**：
   - `adFilterService` 新增 `AdFilterLastSummary`、`getLastSummary()`、`recordPlaybackFallback()` 與 `formatAdFilterLastSummary()`，於 `resolvePlayableUrl()` 完成與本機過濾清單播放失敗退回時記錄最近結果（僅存脫敏 host、過濾段數/秒數與原因，不存完整 URL/token）。
   - `AdFilterSection` 新增狀態標籤（「已開啟」/「預設關」）、支援來源 chips（`量子`、`非凡`、`iKun`、`重複/廣告特徵`），並將「目前狀態」列升級為「最近結果」摘要（異常/退回時以警示色顯示）。
4. **`StyledButton` disabled 焦點修正（`components/StyledButton.tsx`）**：
   - `disabled` 變為 `true` 時以 `useEffect` 重置 `isFocused` 為 `false`，且動畫改用 `useButtonAnimation(isFocused && !disabled)`，避免按鈕禁用後殘留放大／焦點態。
5. **版號與測試同步（`app.json`、`app/settings.tsx`、`components/settings/UpdateSection.tsx`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts`）**：
   - `versionCode` 由 `23` bump 至 `24`，設定頁與更新區塊標題更新為「JOJO TV 改版 v24（基於 1.3.14）」。

### 待真機驗證（v24）
1. 開啟廣告過濾並播放**量子**來源影片後，進入設定頁確認「播放前廣告過濾 → 最近結果」一行正確顯示移除段數/秒數或未命中/退回原因（含 host、不含完整 URL/token）。
2. 確認 v23 已通過之 seek（快轉/快退、進度條）、設定頁 TV 捲動至底部儲存鈕與焦點鏈無迴歸。
3. 確認廣告過濾預設關閉、自動更新關閉，覆蓋安裝後原有設定保留。

---

## v25（2026-12-25）增量手機 iOS 美化與滑動優化三檔 + 版號 bump

- **來源**：外部 patch 更新版 `../incoming-v25/jojo-tv-v24.patch`（`42094` bytes，sha256 `1f2bfcb5e54a1040fd3e5c27dc0bb4c77ca662f2e145b62e7aac1144186ae1a3`）。
- **套用範圍**：僅以 `git apply --include=...` 增量套用手機 iOS 美化與滑動優化三檔，**其餘內容 v24 已套用**。
- **不迴歸原則**：未碰 TV 焦點鏈、seek 邏輯、設定頁捲動架構、廣告過濾預設關、自動更新關；本輪未建置、未 commit。

### 變更檔案
1. **手機滑動優化（`components/CustomScrollView.tsx`）**：
   - `scrollEventThrottle={isMobile ? 32 : 16}`、`removeClippedSubviews={isMobile}`（TV 端維持不變）。
2. **手機海報卡 iOS 美化與穩定度（`components/VideoCard.mobile.tsx`）**：
   - 移除每卡進場淡入 `Animated.timing`（減少捲動期動畫開銷）。
   - `posterUri` / `posterSource` / `handleImageError` 改以 `useMemo` / `useCallback` 快取，無海報或載入失敗時顯示佔位圖示與兩行片名。
   - 微調評分／續播角標邊框與底色、進度條高度（`3.5`）、標題字距與 `tabular-nums`。
3. **手機底部導覽列 iOS 美化（`components/navigation/MobileTabContainer.tsx`）**：
   - 切換分頁改用 `router.replace`（點擊當前分頁直接 return，避免堆疊重複頁面）。
   - 啟用分頁圖示加上圓角膠囊底色（`iconWrapActive`），微調上邊線透明度與底部間距。
4. **版號與斷言同步**：
   - `app.json`（`expo.android.versionCode`）與 gitignored 的 `android/app/build.gradle`（`versionCode`）：`24` → `25`。
   - `app/settings.tsx`、`components/settings/UpdateSection.tsx` 版本顯示字串：`JOJO TV 改版 v24（基於 1.3.14）` → `v25`（未更動焦點鏈與捲動邏輯）。
   - `stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts` 版號斷言同步至 `25` / `v25`。

### 待真機驗證（v25）
1. 手機版首頁／搜尋／收藏捲動流暢度與海報佔位圖顯示。
2. 手機版底部 Tab 切換（無頁面重複堆疊）與膠囊選中態視覺。
3. 確認 TV 端既有焦點鏈、seek、設定頁捲動無迴歸（待後續建置上機）。

---

## v26（2026-12-25）TV 邊界對齊（縮小 safe margin）與來源聚合／逾時／錯誤分類修復

> 本輪僅修改程式碼、測試與文件；**未建置 APK、未上傳、未推 GitHub、未 bump `versionCode`、未 commit**。焦點鏈核心、seek、設定頁捲動、廣告過濾預設關、自動更新關均未更動；`TvSafeArea` 非 TV passthrough 未更動。

### 一、TV 邊界對齊（縮小 safe margin）
- **問題**：JOJO 回報 TV 版上方與左方未對齊螢幕邊界、畫面感覺被縮小。原 `constants/TvLayout.ts` 設定 `ratio h 0.04 / v 0.035`、`bounds h[24,96] v[16,54]`，導致 960x540 機上盒四周留白過寬。
- **修改**：
  - `constants/TvLayout.ts`：`TV_SAFE_MARGIN_RATIO` 調整為 `{ horizontal: 0.025, vertical: 0.025 }`；`TV_SAFE_MARGIN_BOUNDS` 調整為 `{ horizontal: { min: 16, max: 64 }, vertical: { min: 12, max: 36 } }`；左右一致、上下一致。
  - 內距 `gridPaddingH` 維持原值（960x540 為 `12dp`、1280x720 為 `13dp`、1920x1080 為 `16dp`），大於卡片 `scale 1.06` 放大單側溢出量（約 `3.4–6.8dp`），確保焦點外框與放大不被裁切；可用內容寬度增加（960x540 +28dp、1280x720 +38dp、1920x1080 +58dp），頂欄 `TvTopNav` 時鐘／登出空間更充裕不溢出。
  - `constants/__tests__/TvLayout.test.ts`：同步更新三種解析度與上下限 clamp 期望值，並新增斷言確保 960x540 邊距符合目標及 `gridPaddingH` 足夠容納 `1.06` 焦點放大不裁切。

| 解析度（dp） | 調整前 左右 / 上下 | 調整後 左右 / 上下 | 內容寬度變化 |
| --- | --- | --- | --- |
| 960 × 540（機上盒） | 38 / 19 | **24 / 14** | 884 → 912（+28） |
| 1280 × 720 | 51 / 25 | **32 / 18** | 1178 → 1216（+38） |
| 1920 × 1080 | 77 / 38 | **48 / 27** | 1766 → 1824（+58） |
| 400 × 300（下限 clamp） | 24 / 16 | **16 / 12** | — |
| 3840 × 2160（上限 clamp） | 96 / 54 | **64 / 36** | — |

### 二、來源聚合診斷與修復
- **LunaTV API 實測抽樣**：本機容器 `moontv-core:3002` 之 `/api/server-config` 回 200（`LUNA TV` / `kvrocks` / `Version 100.1.3`），但 `/api/search/resources`、`/api/search`、`/api/search/one` 皆回 **401 Unauthorized**（依規定不探測/不讀取憑證），故本次以程式碼路徑分析與單元測試驗證為主。
- **診斷根因**：
  1. `stores/detailStore.ts` 標準搜尋無並發上限與單一來源逾時保護，且會等待所有來源及最長 4 秒的 m3u8 解析度探測完成才更新可用來源。
  2. `services/api.ts` 與 `detailStore.ts` 使用嚴格 `item.title === query` 過濾，空白/全形標點/大小寫差異會誤丟可用來源。
  3. `preferredSource` 模式下，`detailStore.init()` 仍等待背景 `api.searchVideos()` 完成（無 `signal`、無逾時）；偏好源失敗時若 `/api/search` 回空，未退回逐源搜尋。
  4. 錯誤訊息未區分逾時/網路錯誤/401/無結果/部分失敗（且為簡體中文），`app/detail.tsx` 錯誤頁缺少「重試」按鈕，也未同步顯示失效標籤。
  5. 健康排序 `sortBySourceHealth` 與 `getNextAvailableSource` 不會移除來源（僅排序與自動換源暫時略過 10 分鐘內失敗源），`SourceSelectionModal` 亦無 `disabled`，手動選源不被阻擋。
- **修法**：
  - `services/api.ts`：新增 `normalizeTitleForMatch()`（去頭尾與多餘空白、全形標點轉半形、不分大小寫），套用於 `searchVideo`；`searchVideos` 補上可選 `signal?: AbortSignal`。
  - `stores/detailStore.ts`：
    - 新增並發上限 `SOURCE_SEARCH_CONCURRENCY = 5`、單源逾時 `10_000ms`、聚合搜尋逾時 `12_000ms`、瞬時網路錯誤自動重試一次（200ms 延遲；逾時/401/取消不重試）。
    - 來源一到達即先行合併（僅先等本機 `loadSourceHealth()`），m3u8 解析度改為背景非阻塞回填；手動選源（`isDetailUserSelected`）不被後到來源覆寫；預設 `detail` 優先選有集數的來源。
    - `preferredSource` 成功時立即結束 `loading` 並於背景合併其他來源（以 `allSourcesLoaded` 標示）；失敗或回空時先試 `/api/search`（帶逾時），仍無結果且非 401 則退回逐源搜尋。
    - 新增錯誤分類與繁體中文訊息（`no_enabled_sources` / `timeout` / `network` / `unauthorized` / `partial_error` / `no_results` / `unknown`）及 `errorReason` / `searchStats`；有任一可用來源時不因部分來源逾時或錯誤報整體失敗。
  - `app/detail.tsx`：錯誤頁（TV/手機/平板）顯示具體錯誤原因並新增「重試」按鈕；來源清單同步顯示「失效」/「曾失敗」標籤（不設 `disabled`，手動選源不受阻擋）。
- **新增測試**：`stores/__tests__/detailStore.test.ts` 新增 6 條測試涵蓋背景後到合併不覆寫手動選源、部分逾時仍保留可用源、全部失敗原因分類、並發上限控制與標題正規化。

### 三、找不到源時自動擴大搜尋（v26 補完）
- **新增 `services/searchVariants.ts`**：純 TypeScript、無 RN 相依之查詢變體產生器（精簡雙向簡繁對照表 598 對影視常見字，無冗餘字典、排除 `台/后/干/里` 等易歧義字）：
  1. 原名（`trim`）
  2. 去季/集後綴（`第X季`、`第X部`、`第X集`、`Season X`、`SXX`、`SXXEYY`、`EPxx`、`Part X`，含括號型與裸後綴）
  3. 去括號副標與多餘空白/標點
  4. 對以上各層依序產生簡體／繁體雙向轉換
  - 全程以 `normalizeTitleForMatch` 去重、跳過空字串，並設預設上限 `DEFAULT_MAX_SEARCH_VARIANTS = 8`。
- **`stores/detailStore.ts`**：
  - 僅在 `reason === "no_results"`（且非 `401 unauthorized`、非 `timeout`、非 `no_enabled_sources`）時啟動 `runExpandedVariantSearch`，涵蓋標準搜尋與 `preferredSource` 退回兩條路徑。
  - 上限與逾時：`EXPANDED_SEARCH_MAX_VARIANTS = 8`（原名除外最多 7 個變體）、`EXPANDED_SEARCH_TIMEOUT_MS = 20_000` 總時間預算；尊重 `AbortSignal`；任一變體回 `401` 立即中止並回報 `unauthorized`。
  - 每個變體先試 `api.searchVideos(variant)`，無可用劇集源時再重用已快取的 `enabledResources` 逐源搜尋 `api.searchVideo(variant)`（沿用並發上限與逾時保護）。
  - 找到可用源（含 `episodes.length > 0`）即停止擴大；全程合併去重（依 `source`）、健康排序、不覆寫手動已選（`isDetailUserSelected`）；新增 `expandedQuery` 記錄命中變體。
  - 只有全部變體用盡或逾時仍無結果才回報 `no_results`。
- **搜尋頁評估與決定（`app/search.tsx`）**：
  - 評估結果：**適用且已一併套用**（低風險、僅 ~30 行、不動任何 TV 焦點鏈或佈局）。搜尋頁原本僅打一次 `api.searchVideos(term)`，使用者輸入繁體或帶季數片名時容易回空。
  - 做法：原詞回空時依序嘗試 `generateSearchVariants(term, { maxVariants: 5 }).slice(1)`（預算 `12_000ms`，加上 `searchRequestIdRef` 防過期回應覆寫）；命中即停止並保留原詞作為歷史與快照鍵，結果數提示「已自動改以『…』擴大搜尋」；網路/401 錯誤直接中止並顯示重試。
- **新增測試**：
  - `services/__tests__/searchVariants.test.ts`（8 條）：字典完整性（無重複/無同字/精簡規模）、去季集/括號/標點、簡繁雙向、去重、上限、空輸入。
  - `stores/__tests__/detailStore.test.ts`（新增 7 條）：`no_results` 擴大命中即停、逐源退回合併與健康排序、401/逾時/無啟用源不擴大、變體遇 401 立即中止、空集數跨變體合併補齊、全失敗才報錯與時間預算中止、`preferredSource` 退回路徑擴大。

### 待真機驗證（v26）
1. 960x540 機上盒目視確認左/右 24dp、上/下 14dp 是否貼齊邊界且無 overscan 切邊；頂欄 `TvTopNav` 時鐘/登出與左側分類列不溢出；卡片聚焦放大（1.06）與邊框完整不被裁切。
2. 確認先前「找不到源／顯示錯誤」的影片能更快顯示可用源，並持續背景合併其餘來源；全失敗時錯誤訊息能具體呈現原因且「重試」可重新觸發。
3. 確認「失效」/「曾失敗」標籤的來源在詳情頁與換源彈窗皆仍可手動點擊切換；手機/平板版面與捲動無迴歸。
4. 實機測試繁體片名或帶「第X季／（副標）」片名於詳情頁與搜尋頁是否能自動擴大搜尋並順利命中片源。

## v27（2026-12-26，GitHub 同步建置）
- GitHub commits `91b60ab`（AGC post-MBC limiter postGain 1:1 closed-loop、settings/home updates、versionCode 27）與 `59813fb`（Mid-Playback Stall Monitor：播放中卡住 10s nudge、18s 自動換源），共 16 檔，arm 工作區與 GitHub 逐檔一致。
- 驗收：Jest 422/423（唯一既有 ThemedText 快照）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors、APK versionCode 27 同簽名 fac61745、Drive「TV APK」與 Tailscale 下載已確認。
- 待真機驗證：AGC 廣告音量壓制、播放中卡頓自動換源、seek/設定頁捲動無迴歸。

---

## v28（2026-12-26，批次 0+1）原生 Media3 播放器 PoC＋雙引擎 VOD

> 本輪僅修改程式碼、測試、overlay 與文件；**未建置 APK、未上傳、未推 GitHub、未 bump `versionCode`（維持 `27`）**。廣告過濾規則/預設（關）、自動更新（關）、舊版引擎 seek/焦點鏈與 `LivePlayer` 直播皆未更動。

### 架構
- **原生 Kotlin Overlay（Old Architecture 相容）**：`xml/java/com/oriontv/nativeplayer/`
  - `NativePlayerController.kt`：以單一 `ExoPlayer` 實例於 Android Main Looper 管理播放（HLS `HlsMediaSource` + `DefaultMediaSourceFactory` + `DefaultHttpDataSource` 支援 custom headers / cross-protocol redirects + `SeekParameters.EXACT` + 倍速）。事件透過 `RCTDeviceEventEmitter` 派發：`OrionNativePlayerStatus`（`{state, positionMs, durationMs, isBuffering, isPlaying}`；`durationMs` 未知時明確回 `-1`）、`OrionNativePlayerError`（`{code, message, host}`；`host` 僅回 hostname、訊息脫敏不洩漏 URL/token）、`OrionNativePlayerEnded`。
  - `NativePlayerView.kt`：`FrameLayout` 內包 `SurfaceView`，明確設定 `isFocusable=false` / `FOCUS_BLOCK_DESCENDANTS` / 不置頂不搶 TV 焦點，支援 `contain`/`cover`/`stretch` 與 `onLayout` 比例計算。
  - `NativePlayerViewManager.kt`：`OrionNativePlayerView` ViewManager，`onDropViewInstance` 安全釋放對應 view 世代的播放器（防止舊頁晚到釋放新頁）。
  - `NativePlayerModule.kt`：`OrionNativePlayer` 原生模組，提供 `load(url, options)` / `play()` / `pause()` / `seekTo(ms)` / `setRate(rate)` / `getStatus()` / `release()`。
  - `NativePlayerPackage.kt`：以 per-`ReactApplicationContext` `WeakHashMap` 共用單一 `NativePlayerController`。
- **Media3 版本與理由**：選用 **`androidx.media3:media3-exoplayer:1.4.1`** 與 **`androidx.media3:media3-exoplayer-hls:1.4.1`**。
  - 與本專案 `compileSdk 34` / `targetSdk 34` / `minSdk 23` / `AGP 8.2.1` / `Kotlin 1.9.23` 完全相容。
  - 使用 `androidx.media3.*` namespace，與 `expo-av` 的 `com.google.android.exoplayer:exoplayer:2.18.1` 無類別名稱衝突。
  - 本批不新增 `media3-datasource-okhttp`（避免動到 RN 的 `okhttp 4.9.2` 依賴且本批不掛 `CompositeTrustManager`）。
- **`scripts/copy-config.sh` 與 `xml/proguard-rules.pro`**：
  - 明確路徑原子複製（`mktemp` + `mv -f`）與 symlink 拒絕檢查涵蓋 5 個 `.kt` 檔。
  - 冪等 patch `MainApplication.kt`（註冊 `NativePlayerPackage()`）與 `android/app/build.gradle`（加入 Media3 1.4.1 依賴），並修正 `strip_code_comments` 誤把 `// ... '**/SCCS/**'` 內 `/*` 當成區塊註解的問題。
  - ProGuard 加入 `-keep class com.oriontv.nativeplayer.** { *; }`。
- **JS/TS 雙引擎整合**：
  - `services/nativePlayer.ts`：完整型別 adapter、模組缺失時安全 fallback 報錯不 crash、`mapNativeStatusToAVStatus`（直接使用 Media3 真實 `durationMs`，未知留 `undefined`）、`createNativePlayerVideoHandle`（讓 `playerStore` 與 `StallMonitor` 共用操作介面）。
  - `components/NativePlayerView.tsx`：安全封裝 `requireNativeComponent('OrionNativePlayerView')`，非 Android 或未註冊時退回空非聚焦 `<View>`。
  - `services/storage.ts`、`stores/settingsStore.ts`：新增 `playbackEngine: 'legacy' | 'native'`，**預設 `'legacy'`**，點擊即持久化並於 `saveSettings()` 一併儲存。
  - `components/settings/PlaybackEngineSection.tsx`、`utils/settingsFocus.ts`、`app/settings.tsx`：設定頁新增「播放引擎（實驗）：舊版引擎（預設）／原生引擎（實驗）」，接入 `settingsFocus` 顯式雙向焦點鏈與 `onFocus` 捲動（手機版亦支援分段切換）。
  - `app/play.tsx`、`stores/playerStore.ts`：進播放頁即鎖定當次 `playbackEngine`（切換需重進播放頁生效）；`native` 模式僅套用點播 VOD，保留 watchdog、自動換源（上限 5）、續播位置、廣告過濾本機代理 URL、健康排序、`MidPlaybackStallMonitor`、seek 累積、Back 退出 loading；原生模式略過 `getDurationFromM3U8` 與廣告過濾 `statsDurationMs` 估算，完全依賴 Media3 真實時長；`legacy` 路徑與 `LivePlayer` 直播維持不變。

### 已知限制（批次 0+1）
- **原生引擎暫無音量增強／AGC**：本批不掛 `AudioVolumeModule` / `Visualizer AGC`，`PlayScreen` 於原生引擎模式下不呼叫 `acquireAudioVolumeSession` / `applyAudioVolumeMode`（留待批次 2）。
- **原生引擎暫無自訂憑證（`CompositeTrustManager`）**：本批使用系統預設憑證 + `network_security_config.xml`（Certum / ISRG Root X1 已由 XML 信任），ffzy 類 SSL 客製 TrustManager 留待批次 2。
- **需重進播放頁生效**：播放中修改引擎設定不影響當前播放頁。
- **未編譯驗證 Kotlin**：依任務要求本輪未執行 Gradle `assembleRelease`（由監督者負責建置與 bump `versionCode`）。

### 待真機驗證清單（v28）
1. 設定頁 TV 方向鍵從「音量增強」往下經「播放引擎（實驗）」兩顆按鈕左右切換再到「遠端輸入」，上下反走無斷鏈且每次聚焦皆捲入可視範圍；手機版可正常切換並重開 App 維持選項。
2. 維持預設「舊版引擎」播放點播／直播、seek、AGC、廣告過濾、換源與設定頁無迴歸。
3. 切換為「原生引擎（實驗）」重進播放頁播 VOD（一般 m3u8 + 開啟廣告過濾本機代理 URL）：確認畫面正常顯示、控制列/彈窗覆蓋於 `SurfaceView` 上方不搶焦點、時間軸顯示真實時長。
4. 原生引擎測試：連續快轉/快退精確 seek、倍速切換、續播位置、片尾自動下一集、斷線/失效源自動換源（上限 5）、Mid-Playback Stall Monitor 恢復、loading 期按返回退出、離開播放頁確認播放器釋放無背景殘音。
5. 驗證批次 2 前原生引擎暫無 AGC／音量增強行為符合設定頁說明。

### 監督者驗收（v28，2026-12-26）
- versionCode bump 28（app.json/build.gradle/設定頁顯示/版號斷言同步），copy-config 連跑兩次冪等 versionCode=28。
- Jest 431/432（唯一既有 ThemedText 快照，+9 新測試全過）、tsc 34 既有 0 新增、ESLint 改動檔 0 errors。
- assembleRelease BUILD SUCCESSFUL 5m37s（Media3 1.4.1 Kotlin 編譯通過，PoC 編譯驗證成立）；JOJO-TV-v28.apk 66,907,215 bytes、com.oriontv、versionCode 28、簽名 fac61745 同 v27 可覆蓋安裝。
- Drive「TV APK」上傳大小相符，Tailscale 下載 HEAD 200。備份 patch arm ~/oriontv-adfilter/jojo-tv-v28.patch。GitHub 未推，等 JOJO 批准。
- 真機未驗證：切原生引擎播量子/seek/換源/Back、設定頁新列焦點鏈、舊引擎無迴歸。

---

## v29（2026-12-26，GitHub 同步建置）
- GitHub commit `4603a710`「JOJO TV v29: explicit isUserPaused stall monitor (+1.5s nudge), AppState background-only pause, darker controls scrim, cleanup empty files, versionCode 29」，共 10 檔（+32/−15）：刪除空檔 `0.05`/`0.15`/`1.0`，`app.json`/`app/settings.tsx`/`components/settings/UpdateSection.tsx`/版號斷言測試 bump v29，`app/play.tsx`、`stores/playerStore.ts`、`components/PlayerControls.tsx` 行為改動。arm 工作區與 GitHub 逐檔一致（8 個修改檔 sha256 全 SAME），未重複推送 GitHub。agy headless 權限被拒，docs 由 Muse 補。
- 改什麼：卡頓監控改以顯式 `isUserPaused` 判斷是否應播放（使用者暫停時不誤觸 nudge/換源），nudge 前進 +1.5 秒；AppState 僅在進入 background 時暫停並存進度（inactive 不暫停）；播放控制列 scrim 加深提升可讀性。
- 為什麼：v27 Mid-Playback Stall Monitor 需區分使用者主動暫停與真卡頓，避免暫停/切背景時誤判換源。
- 驗收（Muse 親自複跑）：copy-config 連跑兩次冪等 versionCode=29；Jest 431/432（唯一既有 ThemedText 快照）；tsc 34 既有 0 新增；ESLint 改動檔 0 errors；assembleRelease BUILD SUCCESSFUL；JOJO-TV-v29.apk 66,907,190 bytes、com.oriontv、versionCode 29、簽名 fac61745 同 v28 可覆蓋安裝；Drive「TV APK」上傳大小相符；備份 patch arm ~/oriontv-adfilter/jojo-tv-v29.patch。
- 待真機驗證：暫停超過 18 秒不觸發卡頓 nudge/自動換源；切到背景暫停、回前景不誤換源；真卡頓 10s nudge/18s 換源仍正常；控制列 scrim 文字可讀；seek、設定頁捲動、雙引擎預設 legacy 無迴歸。未宣稱真機通過。

---

## v30（2026-12-26，取消卡住／逾時自動換源）
- **改什麼**：
  - `app/play.tsx`：移除 `MidPlaybackStallMonitor`（播放中 10s 誤判 nudge +1.5s 與 18s 自動換源）及 unused import。
  - `app/play.tsx`：移除 `watchdog_timeout` 的 `shouldAutoSwitchOnWatchdogTimeout` 自動換源分支，改為顯示錯誤（`setPlaybackError`）讓使用者手動重試或選源。
  - `app.json`、`app/settings.tsx`、`components/settings/UpdateSection.tsx`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts`：版號升至 **v30（`versionCode: 30`）**。
- **為什麼**：JOJO 回報並附 TV 截圖（`ffzy` 15.5s、`dyttzy` 17.6s `watchdog_timeout`），沒卡住或稍慢時也被誤判自動換源，造成很大困擾。
- **驗收**：`yarn prebuild` + `yarn copy-config` 連跑兩次冪等（`versionCode=30`）；Jest 相關測試全過；ESLint 改動檔 0 errors。
- **待真機驗證**：
  - 播放較慢或短暫頓挫的來源（如 `ffzy`、`dyttzy`）時不再自動換源，不會誤跳「偵測到畫面卡住」。
  - `watchdog_timeout` 若真的發生會停在錯誤畫面供手動重試／手動換源，按 Back 可退出。
  - 預設舊引擎、seek、設定頁捲動、廣告過濾（失敗 fallback 原網址）皆無迴歸。

---

## v31（2026-12-26，全 App 統一音量均衡＋夜間/平衡模式＋lunatv-adproxy 規則升級）
- **改什麼**：
  - **原生 Media3 引擎接入 AudioVolume/AGC**：`NativePlayerController.kt` 暴露 `activeAudioSessionId`（建立 ExoPlayer 時更新、釋放時歸零）；`AudioVolumeModule.kt` 的 `findPlayerAudioSessionIdOnUiThread()` 優先讀取 `NativePlayerController.activeAudioSessionId`，再退回掃描 expo-av `VideoView`；`app/play.tsx` 移除 `if (isNativeEngine) return;` 限制，使**舊版引擎 VOD + 原生 Media3 VOD + 直播 `LivePlayer`** 全 App 共用同一套音量均衡。
  - **新增「夜間／平衡」模式（`balanced`）**：同步更新 `services/audioVolume.ts`、`services/agcController.ts`、`AgcController.kt`、`AudioVolumeModule.kt`、`components/settings/AudioVolumeSection.tsx`（目標 RMS `-16 dB`、MBC 門檻 `-42 dB`、壓縮比 `18:1`、Attack `2 ms`、Release `600 ms`、Limiter `-4.0 dB`），並微調 AGC 爆音反應速度（`ATTACK_STEP_MAX_DB` `1.5 -> 2.0`）與換源收斂速度（`SOURCE_CHANGE_RECOVERY_STEP_DB` `0.10 -> 0.25`）。
  - **VPS 伺服器端去廣告代理升級（`~/lunatv-adproxy/server.py`）**：補齊 Rule 4（重複短段，去 query/fragment 比對）與 Rule 5（廣告路徑關鍵字，低於 20% 安全閘門），並在刪除 discontinuity 區塊時一併移除過期的 `#EXT-X-DISCONTINUITY-SEQUENCE`；合成測試 3/3 廣告段正確移除且服務重啟 `/health` 200。
  - **版號**：升至 **v31（`versionCode: 31`）**。
- **為什麼**：JOJO 回報希望統一整個 App 音量不要忽大忽小，並一次落地建議的廣告過濾改進方案。
- **驗收**：`yarn prebuild` + 連跑兩次 `yarn copy-config` 冪等（`versionCode=31`）；Jest 與 ESLint 驗證；`lunatv-adproxy` 合成自測通過。
- **待真機驗證**：
  - 舊版引擎 VOD、原生 Media3 VOD、直播 `LivePlayer` 切換時皆套用同一套音量均衡，無背景爆音或靜音卡死。
  - 設定頁「音量增強」出現「夜間／平衡」選項，TV 方向鍵左右焦點鏈與手機分段切換正常。
  - `balanced` 模式下對白音量穩定、突發廣告/爆音可快速壓制。
  - 若使用 VPS `lunatv-adproxy`（port 3003），驗證 Rule 4/5 過濾與不影響正片播放。

---

## v32（2026-12-26，批次 2A）原生 Media3 引擎接入 CompositeTrustManager（ffzy 憑證）

- **改什麼**：
  - `scripts/copy-config.sh`：冪等 patch `android/app/build.gradle` 加入 `implementation("androidx.media3:media3-datasource-okhttp:1.4.1")` 並加入驗證斷言。
  - `xml/proguard-rules.pro`：補上 `-keep class com.oriontv.network.** { *; }`（保留既有 `CompositeTrustManager` 規則）。
  - `xml/java/com/oriontv/network/CompositeTrustManager.kt`：新增 `nativeOkHttpInitCount`、`nativeTlsStartCount`、`nativeTlsOkCount`、`nativeTlsFailCount` 四組 `AtomicInteger` 與對應 `@JvmStatic` 記錄方法，於 `getDiagnostics()` 追加 `;nativeTls=...(ok=...,fail=...,init=...)`（既有欄位完全保留）。
  - `xml/java/com/oriontv/nativeplayer/NativePlayerController.kt`：
    - 新增單一開關常數 `USE_OKHTTP_DATASOURCE = true`（不進設定頁 UI；改回 `false` 即退回 `DefaultHttpDataSource`）。
    - 以 `CompositeTrustManager.getOrCreate(reactContext)` 建立單例 `OkHttpClient`（connect/read timeout 沿用 `DEFAULT_TIMEOUT_MS`、`followRedirects(true)`、`followSslRedirects(true)`、使用 OkHttp 預設 `HostnameVerifier`，絕不 trust-all），並透過被動 `EventListener` 記錄原生 TLS 握手次數/成敗。
    - `load()` 改以 `OkHttpDataSource.Factory(client).setDefaultRequestProperties(headers)` 取代 `DefaultHttpDataSource.Factory`，其餘 `DefaultDataSource` / `HlsMediaSource` / `DefaultMediaSourceFactory` 組裝、`releaseForView` 世代 guard、`activeAudioSessionId` 與 status 事件格式（不加 `uri`）全部維持不變。
    - `onPlayerError()`（與 `load()` catch）檢查 cause chain（含循環防護與深度上限 8），若含 `SSLHandshakeException` 或 `CertPathValidatorException`，錯誤碼回 `SSL_TRUST_ANCHOR`；訊息脫敏、host 只回 hostname；**不新增自動換源**。
  - `utils/playbackError.ts`、`services/nativePlayer.ts`：`SSL_KEYWORDS` 加入 `"SSL_TRUST_ANCHOR"`；`normalizeNativePlayerError` 追加 `sanitizePlaybackErrorDetail` 雙層脫敏，確保錯誤訊息不含完整 URL/token。
  - `services/trustDiagnostics.ts`、`components/settings/TrustDiagnosticsSection.tsx`：新增 `formatNativeTrustCallSummary()`，於設定頁憑證診斷區塊補一行非聚焦文字顯示 TrustManager 總呼叫次數與原生 TLS 握手計數（不動焦點鏈）。
  - 測試更新：`scripts/__tests__/copyConfig.test.ts`、`utils/__tests__/playbackError.test.ts`、`services/__tests__/nativePlayer.test.ts`、`services/__tests__/trustDiagnostics.test.ts`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts`。
  - 版號：`app.json`、`android/app/build.gradle`、`app/settings.tsx`、`components/settings/UpdateSection.tsx` bump 至 **v32（`versionCode: 32`）**；預設播放引擎維持 `legacy`。
- **為什麼**：批次 2A（規格 `~/batch2-spec-20261226.md` §2）。原原生 Media3 路徑使用 `DefaultHttpDataSource`，無法注入自訂 `SSLSocketFactory`/`TrustManager`，在信任庫缺根之 Android TV 機上盒播放非凡（ffzy）會遇 `Trust anchor not found`。
- **驗收**：
  - `scripts/copy-config.sh` 連跑兩次冪等通過（首跑 `media3(patched)`、次跑 `media3(skip)`、`versionCode=32`，管理檔 `diff -ru` 為空）。
  - Jest 全跑：**434 / 435 passed**（40 / 41 suites；唯一失敗為既有 `components/__tests__/ThemedText-test.tsx` 快照 `#11181C` vs `#ECEDEE`）。
  - TypeScript（`tsc --noEmit`）：**34 個既有錯誤，0 新增**。
  - ESLint（全部 12 個改動 JS/TS/TSX 檔）：**0 errors**（7 個既有 `import/first` warnings，位於 `jest.mock` 後）。
  - `assembleRelease`：`BUILD SUCCESSFUL in 5m 25s`；APK `android/app/build/outputs/apk/release/app-release.apk`（`66,914,313` bytes）、套件名 `com.oriontv`、`versionCode='32'`、`versionName='1.3.14'`、`application-label:'JOJO TV'`、簽名 SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`（與 v31 完全相同）。
  - 未上傳 Google Drive、未推送 GitHub、預設播放引擎維持 `legacy`。
- **待真機驗證**：
  - 切換至「原生引擎（實驗）」重進播放頁，播放非凡（ffzy）原本 `Trust anchor` 失敗的集數，確認能否正常播放或正確分類為 `SSL_TRUST_ANCHOR`（無 URL/token 洩漏、無自動換源）。
  - 進入設定頁「憑證信任診斷（ffzy）」，確認新增的「原生引擎 TrustManager 呼叫計數」一行有正確顯示且播放後數字增加。
  - 確認引入 `media3-datasource-okhttp:1.4.1`（可能升級 OkHttp 依賴）後，RN 網路（LunaTV API 搜尋／詳情／海報圖片）與舊版引擎 `legacy` 播放皆無迴歸。
  - 確認一般 HTTPS m3u8、本機廣告過濾代理 URL、帶 custom headers 來源於原生引擎可正常播放。

---

## v33（2026-12-26，批次 2B）AGC 原生路徑時序／rebind／釋放與 balanced 參數一致性補強

- **改什麼**：
  - **session 時序與換源 rebind（原生 Media3）**：
    - `xml/java/com/oriontv/nativeplayer/NativePlayerController.kt`：新增 `EVENT_AUDIO_SESSION = "OrionNativePlayerAudioSession"` 與 `syncAudioSessionId(rawSessionId, emit)`；覆寫 `Player.Listener.onAudioSessionIdChanged(audioSessionId)` 並在 `load()` 的 `exo.prepare()` 後同步與發出事件（僅 session > 0 且變更時派發，不改動 `EVENT_STATUS` 結構亦不加 `uri`）；`ensurePlayer()` 初始化同步 `activeAudioSessionId`，`releaseInternal()` 同步歸零 `activeAudioSessionId` 與 `lastEmittedAudioSessionId`。
    - `services/nativePlayer.ts`：新增 `NATIVE_PLAYER_EVENT_AUDIO_SESSION` 與 `nativePlayer.onAudioSessionChanged(listener)`（僅接收正整數 sessionId，缺模組安全 no-op）。
    - `app/play.tsx`：原生引擎掛載期間延後非 `"off"` 的初始套用至 `nativePlayer.load()` 完成後，避免先綁定全域 session 0；`load()` 成功後立即呼叫 `applyNativeAudioVolume("native_load", true, playbackAttemptId)`，若結果仍含 `@global` 則排程一次 `400ms` 延遲重試；訂閱 `onAudioSessionChanged` 取消重試並立即 rebind；元件卸載／換嘗試／清理時取消重試計時器並阻擋 stale callback。
  - **release 與 session 切換 guard**：
    - `xml/java/com/oriontv/audiovolume/AudioVolumeModule.kt`：於 `applyActiveParamsLocked` 捕捉 `prevSessionId` 並記錄 `Session transition $prevSessionId -> $safeSessionId`；確認並註明永遠先 `stopAgcLocked()` 釋放舊 Visualizer／執行緒、再 `releaseEffectsLocked()` 停用並釋放舊 `DynamicsProcessing` / `LoudnessEnhancer`，最後才綁新 session（避免殘留舊效果與雙重增益）；既有 `commandSeq` / `agcGeneration` / `releaseInternal()` 歸零保護完整保留。
  - **修復 `balanced` 模式參數漂移（Kotlin↔TS 單一來源防線）**：
    - `xml/java/com/oriontv/audiovolume/AgcController.kt`：修正原本共用全域常數 `MBC_KNEE_WIDTH_DB = 10.0` 與 `LIMITER_THRESHOLD_DB = -3.5` 導致 `balanced` 模式漂移的 bug，改為依模式分派並新增 `STANDARD_*` / `BALANCED_*` / `STRONG_*` 常數（`balanced`: `mbcKneeWidthDb = 12.0`、`limiterThresholdDb = -4.0`），`estimateEffectiveRatio()` 改讀實例欄位。
    - `services/audioVolume.ts`：註解補上 `BALANCED_PARAMS`。
  - **測試補強**：
    - `services/__tests__/audioVolume.test.ts`：補 `AUDIO_VOLUME_PARAMS.balanced` 與 `AUDIO_AGC_PARAMS.balanced` 斷言；新增 TS↔Kotlin 參數漂移防護測試（解析 `AudioVolumeModule.kt` 與 `AgcController.kt` 比對三模式全部參數）；新增 `PlayScreen`／`NativePlayerController`／`AudioVolumeModule` session 時序、rebind 與釋放 guard 靜態契約測試。
    - `services/__tests__/agcController.test.ts`：單一真相來源檢查涵蓋 `"balanced"`，並新增 `balanced` 模式閉迴路模擬測試。
    - `services/__tests__/nativePlayer.test.ts`：補 `onAudioSessionChanged` 合法/非法值過濾與缺模組防護測試。
  - **版號與斷言同步**：`app.json`、`android/app/build.gradle`、`app/settings.tsx`、`components/settings/UpdateSection.tsx`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts` bump 至 **v33（`versionCode: 33`）**。預設播放引擎維持 `legacy`，未重做 AGC 架構、未採 Media3 `AudioProcessor`、未疊加 `LoudnessEnhancer`。
- **為什麼**：批次 2B（規格 `~/batch2-spec-20261226.md` §3）。審查發現原生引擎在 `PlayScreen` 掛載時先於 `ensurePlayer()` 套用音量效果且 `load()` 後未 rebind，導致原生路徑停留在 session 0（`dynamics@global|agc-unavailable`）；同時 `AgcController.kt` 的 `balanced` 模式 `mbcKneeWidthDb`（10 vs 12）與 `limiterThresholdDb`（-3.5 vs -4.0）與 TS 端漂移。
- **驗收**：
  - `scripts/copy-config.sh` 連跑兩次冪等通過（`versionCode=33`，第二次全 `skip`，`xml/java/...` 與 `android/app/src/main/java/...` `diff -u` 為空）。
  - Jest 全跑：**437 / 438 passed**（40 / 41 suites；唯一失敗為既有 `components/__tests__/ThemedText-test.tsx` 快照 `#11181C` vs `#ECEDEE`）。
  - TypeScript（`tsc --noEmit`）：**34 個既有錯誤，0 新增**。
  - ESLint（全部 10 個改動 JS/TS/TSX 檔）：**0 errors**（5 個既有 `import/first` warnings，位於 `jest.mock` 後）。
  - `assembleRelease`：`BUILD SUCCESSFUL in 6m 20s`；APK `android/app/build/outputs/apk/release/app-release.apk`（`66,916,434` bytes）、套件名 `com.oriontv`、`versionCode='33'`、`versionName='1.3.14'`、`application-label:'JOJO TV'`、簽名 SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`（與 v32 完全相同）。
  - 未上傳 Google Drive、未推送 GitHub；預設播放引擎維持 `legacy`。
- **待真機驗證**：
  - 原生引擎播量子廣告段音量壓制是否確實掛到播放器真 session（設定頁顯示 `dynamics+agc@session`）且壓制生效。
  - 對白是否穩定不忽大忽小、換源/換集後無爆音或靜音卡死。
  - 拒絕 `RECORD_AUDIO` 權限時靜態壓縮是否仍作用（`dynamics@session|agc-denied`）。
  - `balanced` 夜間／平衡模式實際聽感與夜間抑揚效果；切回舊引擎與直播 session 切換無異常。
  - 離開播放頁後 AGC 不再作用於其他 App 音訊。

---

## v35（2026-12-26）手機版詳情頁選集上移與空集數狀態

- **改什麼**：
  - `app/detail.tsx`：
    - 複查手機版渲染分支（`ResponsiveNavigation` → `MobileTabContainer` → `ResponsiveHeader` → `ScrollView` → `MobileEpisodePill`），確認無條件渲染阻擋、高度裁切或顏色問題；另補 `Array.isArray(detail?.episodes)` 防呆，避免異常來源回傳非陣列時崩潰。
    - 手機版將「選集」區塊移至播放按鈕正下方（簡介與播放源之前），保留 `>30` 集自動分組與 `MobileEpisodePill` 行為；播放源區塊保留在選集之後。
    - 手機版當 `episodes` 為空（`0` 集）時顯示明確空狀態卡片「此來源暫無集數，請換播放源或重試」，並提供「重試」按鈕呼叫既有 `handleRetry`（有 `q` 時顯示）。
    - TV 與平板分支完全未動。
  - `app/__tests__/detailMobile.test.tsx`（新增）：驗證手機版區塊順序（播放鈕 → 選集 → 簡介 → 播放源）、點擊選集跳播放頁、`>30` 集分組切換、空集數空狀態與重試呼叫、非陣列 `episodes` 防呆。
  - `app.json`、`app/settings.tsx`、`components/settings/UpdateSection.tsx`、`stores/__tests__/v4FocusAndStability.test.ts`、`stores/__tests__/v5RefStabilityAndRename.test.ts`：版號 bump 至 **v35（`versionCode: 35`）**；未手改 `android/app/build.gradle`。
- **為什麼**：JOJO 回報手機版詳情頁看不到集數列表可選、也沒有其他選項。實查選集排在簡介與播放源之後（ScrollView 最底端），且空集數時僅顯示空標題「選集（0 集）」。
- **驗收**（Muse 親自複跑）：yarn prebuild＋copy-config 連跑兩次冪等 versionCode=35；Jest 454/455（唯一既有 ThemedText 快照）；tsc 34 既有 0 新增；ESLint 改動檔 0 errors；assembleRelease BUILD SUCCESSFUL 8m14s；JOJO-TV-v35.apk 66,928,774 bytes、com.oriontv、versionCode 35、簽名 fac61745 同 v34 可覆蓋安裝；Drive「TV APK」上傳大小相符；備份 patch arm ~/oriontv-adfilter/jojo-tv-v35.patch。未推 GitHub，等 JOJO 批准。
- **待真機驗證**：
  - 手機版進入詳情頁第一屏即可看到「選集」與集數按鈕，超過 30 集可橫向切換分組。
  - 手機版遇到無集數來源時顯示「此來源暫無集數，請換播放源或重試」與重試鈕，下方仍可切換播放源。
  - 監督者執行 `yarn prebuild`（同步 `android/app/build.gradle` `versionCode 35`）與 `assembleRelease` 後驗證覆蓋安裝及 TV/平板詳情頁無迴歸。

---

## v36（2026-12-26）手機/平板播放器自訂控制列：選集/換源入口＋沉浸

- **改什麼**：
  - 根因：`app/play.tsx` 非 TV 分支不渲染 `PlayerControls`，且 `hooks/useVideoHandlers.ts` 非 TV 用 expo-av `useNativeControls:true`，手機只有原生控制列（快退/暫停/快進/進度/全螢幕），無選集/換源/倍速入口；原生 Media3 引擎手機更無控制列。
  - `useNativeControls` 全裝置關閉；非 TV 分支改渲染自訂 `PlayerControls`（與 TV 同元件，compact 版面 9 鈕手機橫向單列），點畫面切換顯示/隱藏、按鈕點擊不被外層吞掉；播放中 4 秒自動隱藏，暫停或任一 modal 開啟不隱藏、關閉後重新計時；TV 焦點鏈與 `useTVRemoteHandler` 未動。
  - `EpisodeSelectionModal` 手機適配（欄數/高度依方向與螢幕、分組橫向捲動、>30 集分組、目前集高亮、點選切換該集）；`SourceSelectionModal` 手機寬度小修。Back 先關面板（既有 `resolvePlayBackAction`，新增手機路徑測試）。
  - 沉浸：播放頁非 TV 掛 expo-status-bar `<StatusBar hidden />`；`scripts/copy-config.sh` 冪等 patch `styles.xml` 的 `statusBarColor`/`navigationBarColor` 為 `#000000` 修底部白條（系統手勢橫條前景色視 OEM/Android 版本）。
  - 版號 bump v36（app.json/settings/UpdateSection/斷言測試；build.gradle 經 copy-config 同步）。
- **為什麼**：JOJO 手機播放中截圖回報沒看到選集，控制列無選集入口，底部另有白條未沉浸。
- **驗收**（agy Helium 寫、Muse 親自複跑）：copy-config 連跑兩次冪等 versionCode=36；Jest 463/464（唯一既有 ThemedText 快照，新增 playMobile 測試）；tsc 34 既有 0 新增；ESLint 改動檔 0 errors；assembleRelease BUILD SUCCESSFUL 6m5s；JOJO-TV-v36.apk 66,932,288 bytes、com.oriontv、versionCode 36、簽名 fac61745 同 v35 可覆蓋安裝；Drive「TV APK」上傳大小相符；備份 arm ~/oriontv-adfilter/jojo-tv-v36.patch（play/PlayerControls diff）＋ backups/v36-changed-files.tgz（改動檔全份）。未推 GitHub，等 JOJO 批准。
- **待真機驗證**：
  - 手機點畫面顯示控制列，選集/換源/倍速可點，選集面板分組/高亮/切集正常（舊引擎與原生引擎皆測）。
  - 播放中 4 秒自動隱藏、暫停不隱藏、面板開啟不隱藏、Back 先關面板。
  - 狀態列隱藏/離開恢復、底部白條消失。
  - TV 控制列/焦點鏈/seek/設定捲動無迴歸。未宣稱真機通過。

---

## v37（2026-12-26）進度條拖曳 seek＋-10 秒按鈕＋播放頁真沉浸（底部白條）

- **改什麼**：
  - 根因 1（進度條不能拖）：`components/PlayerControls.tsx` 的 `PlayerProgressSection` 進度條只有顯示，`progressBarTouchable` 是無 `onPress`/responder 的 `Pressable`。
  - 根因 2（無 -10 秒）：控制列只有 -30/+30，`stores/playerStore.ts` 只有相對 `seek(delta)`。
  - 根因 3（底部白條）：`app/play.tsx` 非 TV 只掛 expo-status-bar `<StatusBar hidden />`（只藏狀態列、不藏導航列）；`styles.xml` AppTheme parent 為 `Theme.AppCompat.Light.NoActionBar` 且無 `windowLightNavigationBar` 等設定，v36 的黑底 `navigationBarColor` 被 Light 主題/系統對比覆蓋，白條即未隱藏的 navigation bar 手勢區。
  - 拖曳 seek：非 TV 進度條加 `PanResponder`（44dp 熱區、視覺條維持 6px），點按跳轉、拖動即時顯示「拖曳至 mm:ss / 總長」亮綠放大文字與放大 thumb、放開才跳轉一次，terminate 取消不 seek；拖動中 status 不拉回顯示、控制列不被 4 秒 auto-hide 藏掉（store 新增 primitive `isScrubbing`，`app/play.tsx` timer 感知）；duration 未知（real 與 estimated 皆 0）不可拖且呈淡化。TV 進度條維持 `focusable={false}` 無 PanResponder，遙控左右/快轉 seek 不迴歸。座標換算抽 `utils/progressScrub.ts` 純函數。
  - store 新增絕對 `seekTo(positionMs)`，與相對 `seek(delta)` 共用抽出的 `performPlayerSeek` 核心（累積 seek、fresh `getStatusAsync`、estimated duration fallback、attempt guard、延遲存檔 snapshot guard、失敗 Toast 不污染 state 全保留）；雙引擎皆經 `videoRef` adapter `setPositionAsync`，legacy 與 native Media3 共用。seekTo 在累積中以絕對目標覆蓋，之後相對 seek 從新目標累積。
  - -10 秒按鈕：`RotateCcw` icon，順序片頭/-30秒/-10秒/播放/+30秒/下集/片尾/分隔線/選集/倍速/換源共 10 鈕，disabled 同 `canSeek`、走 `seek(-10000)` 累積路徑，未加 +10 秒；三裝置縮緊 minWidth/gap/padding（手機橫向單列 nowrap、TV compact minWidth 56），`MediaButton` label 加 `numberOfLines={1}`。
  - 真沉浸：新增原生模組 `xml/java/com/oriontv/immersive/`（`OrionImmersive`，Android 11+ `WindowInsetsControllerCompat` hide systemBars＋transient swipe、舊版 immersive sticky flags；離開恢復 show＋黑底＋light bars=false＋關 contrast 強制），`services/immersive.ts` wrapper 缺模組安全 no-op；`app/play.tsx` 非 TV 掛載 enter/卸載 exit（涵蓋載入/錯誤分支，TV 不呼叫）。`scripts/copy-config.sh` 冪等落地模組＋MainApplication 註冊＋proguard keep，並 patch styles.xml AppTheme 補 `windowLightStatusBar=false`、`windowLightNavigationBar=false`（targetApi 27）、`navigationBarDividerColor=#000000`（28）、`enforceNavigationBarContrast=false`（29）與驗證斷言。
  - 版號 bump v37（app.json/settings/UpdateSection/斷言測試；build.gradle 經 copy-config 同步）。
- **為什麼**：JOJO 手機 v36 播放截圖回報綠線進度條不能滑動拖到想要的時間、沒有往前 10 秒選項，截圖底部白條仍在。
- **驗收**（agy Helium 寫、Muse 親自審 diff 並複跑）：copy-config 連跑兩次冪等 versionCode=37（全 skip）；Jest 482/483（唯一既有 ThemedText 快照，新增 progressScrub/immersive/seekTo/拖曳/-10秒 測試）；tsc 34 既有 0 新增；ESLint 改動檔 0 errors（19 既有 import/first warnings）；assembleRelease BUILD SUCCESSFUL 5m9s（Kotlin 與 styles 資源編譯通過）；JOJO-TV-v37.apk 66,935,789 bytes、com.oriontv、versionCode 37、簽名 fac61745 同 v36 可覆蓋安裝；Drive「TV APK」上傳大小相符（66,935,789）；Tailscale http://<tailscale-ip>:8096/JOJO-TV-v37.apk HEAD 200 Content-Length 相符；備份 arm ~/oriontv-adfilter/jojo-tv-v37.patch＋backups/v37-changed-files.tgz。未推 GitHub，等 JOJO 批准。
- **待真機驗證**：
  - 手機/平板進度條點按跳轉、拖動顯示目標時間、放開跳轉、不被點畫面切換吞掉、拖超過 4 秒控制列不隱藏、中斷手勢不誤跳；雙引擎（legacy/native）皆測。
  - -10秒 按鈕與連按 -10/-30/+30 累積；手機橫向 10 鈕單列不溢出、標籤不截斷。
  - 播放頁（含載入/錯誤）底部白條消失、邊緣滑動暫時顯示系統列；離開播放頁系統列恢復黑底淺色手勢條。
  - TV 控制列 10 鈕排版/焦點鏈、遙控左右與快轉鍵 seek、設定捲動無迴歸。未宣稱真機通過。
