# MATH FPS — 3D 兒童數學射擊遊戲

用雷射射擊機器人身上的**正確答案**，練習加減與九九乘法。
使用 Three.js 開發，部署在 GitHub Pages；排行榜存在 Supabase，分數由伺服器重播驗證。

## 目前進度

| 階段 | 內容 | 狀態 |
|---|---|---|
| P0 移植地基 | 拆成模組化 Vite 專案、Three.js 升級到 r187、修正 4 個既有問題 | ✅ |
| P1 排行榜 | Supabase 資料庫、暱稱審核、班級代碼、種子＋重播防作弊、本週/總榜/班級榜 | ✅（需部署 Supabase，見下方） |
| P2 擬真機器人 | 人形機甲骨架、步伐貼地 IK、盾牌＋雙肩答案 | ✅（目前用程式建模，可換成 CC0 模型） |
| P3 教學功能 | 常見錯誤型選項＋答錯提示、難度自適應、老師專區（自助建班、學習報表） | ✅（需再執行一次 Deploy Supabase） |

完整規劃見 [docs/PROPOSAL.md](docs/PROPOSAL.md)；原始單檔版本保留在 [docs/original-single-file.html](docs/original-single-file.html)。

### P0 修正的問題
1. **記憶體洩漏**：機器人與特效移除時會釋放貼圖與材質，幾何體共用。
2. **暫停時鏡頭亂轉**：暫停後畫面維持凍結。
3. **重開局會跳波次／暫停時過關會卡關**：改用遊戲時間計時，不再使用 `setTimeout`。
4. **機器人穿柱**：機器人會繞過柱子。

另外：射擊冷卻 0.25 秒（避免亂按猜答案，也是伺服器驗證的依據）；按 ESC 釋放滑鼠時會自動暫停。

---

## 本機開發

```bash
npm install
```

```bash
npm run dev
```
沒有設定後端時是**訪客模式**（可以玩，但沒有排行榜）。

想在本機測試排行榜，可以用內建的模擬 API（使用真正的暱稱審核與分數驗證程式，資料只存在記憶體）：

```bash
npm run mock-api
```

```bash
VITE_API_BASE=http://localhost:8787 npm run dev
```
測試用班級代碼：`K7M3QX`（三年二班）。

```bash
npm test
```

---

## 部署（第一次）

### 1. 建立 Supabase 專案
1. 到 [supabase.com](https://supabase.com) 建立免費專案，記下 **Project ref**（網址 `https://<ref>.supabase.co` 中的 `<ref>`）和資料庫密碼。
2. 到 Account → Access Tokens 建立一組 **Access token**。

### 2. 設定 GitHub repo
到 repo 的 **Settings → Secrets and variables → Actions**：

| 類型 | 名稱 | 值 |
|---|---|---|
| Secret | `SUPABASE_ACCESS_TOKEN` | 上一步的 Access token |
| Secret | `SUPABASE_PROJECT_REF` | Project ref |
| Secret | `SUPABASE_DB_PASSWORD` | 資料庫密碼 |
| Variable | `VITE_API_BASE` | `https://<ref>.supabase.co/functions/v1/api` |

### 3. 設定 Edge Function 的密鑰
Supabase 後台 → Edge Functions → Secrets，新增：

| 名稱 | 值 |
|---|---|
| `IP_HASH_SALT` | 一串隨機字元（用來把 IP 雜湊化，不儲存原始 IP） |
| `ALLOWED_ORIGINS` | `https://<你的 GitHub 帳號>.github.io` |
| `TEACHER_INVITE_CODE` | （選填）設定後，老師在老師專區建立班級時要輸入這個邀請碼；不設定則任何人都能建立班級 |

### 4. 部署
1. Settings → Pages → Source 選 **GitHub Actions**。
2. 把程式碼合併（或 push）到 `main`。**Deploy to GitHub Pages** 會自動建置並發布到 `https://<帳號>.github.io/math-fps/`。
   GitHub 只會在 Actions 頁面列出 `main` 上的 workflow，所以下一步的 **Deploy Supabase** 要在這一步之後才看得到。
3. Actions → 左側選 **Deploy Supabase** → **Run workflow**（建立資料表、匯入暱稱詞庫、部署 API）。

在第 3 步完成之前，網站可以先用訪客模式遊玩；Supabase 部署完成後排行榜就會啟用，不需要重新部署網站。

**更新時的注意事項**：修改了出題或計分規則（`supabase/functions/_shared/game/`）的版本，合併後要**馬上**執行一次 **Deploy Supabase**。新版網站和舊版伺服器出的題目不同，在伺服器更新完成前，成績會被拒絕。還開著舊網頁的玩家，開局時會看到「請重新整理頁面」。

**Keep Supabase awake** 每天會呼叫一次 API，避免免費專案因 7 天無活動而被暫停。

---

## 管理（班級、詞庫、成績）

見 [docs/ADMIN.md](docs/ADMIN.md)。

## 架構

```
index.html, src/                     遊戲前端（Vite + Three.js + Tailwind）
teacher.html, src/teacher/           老師專區（建立班級、學習報表）
supabase/functions/_shared/game/     遊戲規則、出題、重播驗證 ← 前端與伺服器共用同一份
supabase/functions/_shared/          API 處理程式、暱稱審核、老師專區（管理碼、報表統計）
supabase/functions/api/index.ts      Edge Function 入口（接上資料庫）
supabase/migrations/                 資料表、權限、排行榜函式
wordlists/                           暱稱詞庫來源（npm run words:seed 產生 supabase/seed-words.sql）
tests/                               規則、暱稱、API 測試
```

**防作弊（種子＋重播）**：開局時伺服器發一組亂數種子，遊戲用它出題並記錄每次命中。結束時只送出命中紀錄，伺服器用同一份程式重新出題、重算分數，並檢查射擊間隔、波次間隔與實際經過時間。前端送來的分數不會被採用。

**暱稱**：輸入前會提醒規則；輸入時即時檢查，按下開始時伺服器會再檢查一次，不雅暱稱無法開始遊戲。詞庫只存在伺服器，不會傳到瀏覽器。

**教學功能（P3）**：
- 錯誤選項來自孩子常犯的錯（進位忘記加、借位時大減小、看錯運算符號、九九乘法相鄰答案…），答錯時遊戲會顯示對應的小提示。
- 難度自適應：一波全對（且沒有被撞到）下一波會難一點；答對率低於 60% 下一波會簡單一點。調整方式寫在共用規則裡，伺服器重播時會得到一樣的題目。
- 老師專區（`/math-fps/teacher.html`，遊戲開始畫面下方有連結）：老師可以自己建立班級，拿到「班級代碼」給學生、「管理碼」自己保管；用管理碼查看各題型答對率、常見錯誤、需要關心的學生與學生明細，也能下載 CSV、列印、停用或延長班級。管理碼只存雜湊值。

授權與素材來源見 [CREDITS.md](CREDITS.md)。
