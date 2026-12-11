# MATH FPS 升級提案（v0.3）

> 分析對象：`MATH_FPS_-_3D_兒童數學射擊遊戲.html`（單檔，1,921 行）
> 更新日期：2026-12-10
> 標記說明：✅ = 已決定　🔧 = 仍需你決定／細修

## 決策紀錄

| # | 項目 | 決定 |
|---|---|---|
| 1 | 後端 | ✅ Supabase（Postgres + RLS + Edge Functions） |
| 2 | 班級代碼 | ✅ 要做（P1 一起上線） |
| 3 | 防作弊 | ✅ 種子 + 事件重播（不加 Turnstile） |
| 4 | 機器人 | ✅ 綁骨模型 + 進階動作（步伐貼地 IK、上半身瞄準） |
| 5 | 素材 | ✅ 免費授權（CC0） |
| 6 | 答案面板 | ✅ 盾牌 1 個 + 左右肩徽章各 1 個 |
| 7 | 暱稱 | ✅ 輸入前先提醒規則；不雅暱稱**無法進入遊戲** |
| 8 | 班級代碼建立 | ✅ P1 由管理者手動建立（`create_class()`），選填 |
| 9 | 連不上伺服器 | ✅ 訪客模式遊玩，不上排行榜 |
| 10 | 不雅詞庫 | ✅ 開源詞庫（LDNOOBW, CC BY 4.0）篩選＋台灣用語補充 |
| 11 | 提醒文字 | ✅ 採用 2.2 節草稿，未來可再修訂 |
| 12 | 排行榜保留 | ✅ 永久保留 |

---

## 0. 現況架構速覽（同 v0.1）

| 層 | 現況 | 位置 |
|---|---|---|
| 載入 | Tailwind CDN、Three.js **r128**（全域 `THREE`）、Google Fonts | L8–12 |
| 音效 | `SoundEngine`：Web Audio 即時合成 | L435–546 |
| 狀態 | 全域 `STATE` + 散落全域變數 | L549–611 |
| 排行榜 | 記憶體陣列 `leaderboardData`，重新整理即消失 | L567, L1652–1666 |
| 題目 | `generateMathProblem()`，`Math.random()`，錯誤選項 ±1~5 | L725–783 |
| 機器人 | 7 個 `BoxGeometry`，答案面板固定在頭/胸/下腹 | L982–1114 |
| 射擊 | 準心 Raycast 打 `answerHitboxes` | L1198–1261 |

### 移植時一併修正的問題
1. **記憶體洩漏**：全檔無 `dispose()`，每隻機器人約 15 組 Geometry/Material + 4 張 CanvasTexture 只 remove 不釋放。
2. **暫停時鏡頭亂轉**：`animate()` 將 `paused` 視同選單，進入環繞運鏡（L1880）。
3. **重開局跳波次**：過關後 `setTimeout(1400ms)` 未取消，1.4 秒內重開會觸發 `startWave(舊波次+1)`。
4. **機器人穿柱**：僅玩家有柱子碰撞。
5. 錯誤選項缺乏教學意義（P3 改為常見錯誤型）。
6. Tailwind CDN 不適合正式環境；Three r128 過舊。

---

## 1. 機器人擬真方案

### 1.1 定位
> 人形機甲：**比例、動作、行為像真人**，外觀是機器人；答對 = 系統關機（光效散開），不做受傷倒地。

### 1.2 素材（CC0，可放入公開 GitHub repo）✅

| 用途 | 素材 | 授權 |
|---|---|---|
| 人形本體（含 Humanoid 骨架，glTF） | [Quaternius – Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html)（Superhero / Regular / Teen 比例） | CC0 |
| 動作 | [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html)（120+ 動作）＋ [UAL 2](https://quaternius.com/packs/universalanimationlibrary2.html)（免費 Standard 版） | CC0 |
| 備案 | [Animated Robot（OpenGameArt）](https://opengameart.org/content/animated-lowpoly-robot)，14 個動作，骨架是否相容待確認 | CC0 |

**製作流程**（Blender，一次性）：
1. 匯入 Base Character（建議 Regular 比例，約 6.5–7 頭身）。
2. **機甲化**：在骨頭上 parent 低面數裝甲片（頭盔＋LED 面罩、胸甲、肩甲、前臂護甲、護膝），材質改金屬／發光；保留青綠與暗紅兩種配色（沿用現版風格）。
3. 加兩個掛點骨（empty）：`Socket_Shield`（左前臂）、`Socket_Badge_L/R`（左右肩甲）。
4. 合併所需動作 → 匯出單一 `robot.glb`（Draco 壓縮），目標 ≤ 2.5 MB。

🔧 待驗證：UAL 動作名稱與實際內容（下列清單以「需要的動作」為準，缺的用相近動作替代或在 Blender 補做）。

### 1.3 動作清單與狀態機

| 狀態 | 動作 | 說明 |
|---|---|---|
| Spawn | 落地／開機 | 1 秒，期間不可射擊 |
| Approach | Walk / Jog（依速度混合） | 走向玩家、繞柱 |
| Strafe | Strafe_L / Strafe_R | 距離 < 10m 時 30% 機率側移 1.5s |
| Turn | TurnInPlace_L/R | 與玩家夾角 > 60° 時原地轉身，不滑轉 |
| HitReact | 被擊中（疊加層） | 答錯時舉盾擋下、退半步、減速 0.6s |
| PowerDown | 關機 | 答對：跪下＋面罩熄滅＋光粒子散開，1s 後移除 |
| Celebrate | 歡呼 | 碰到玩家：扣護盾後傳送離場（取代自爆） |

```
Spawn → Approach ⇄ Strafe
          ↓ 夾角>60°      ↑
         Turn ────────────┘
答錯 → HitReact → Approach
答對 → PowerDown → 移除
距離 < 2.3m → Celebrate → 扣護盾 → 移除
```

技術：`AnimationMixer` + `crossFadeTo(0.25s)`；Walk/Jog 用權重混合，`timeScale = 實際速度 / 動作原始速度`；每隻隨機個性參數（步幅、速度、側移傾向、相位）。

### 1.4 進階動作（程序式，疊加在動畫之上）✅

| 功能 | 做法 | 解決什麼 |
|---|---|---|
| **步伐貼地（Foot Locking + 雙骨 IK）** | 從動畫曲線偵測腳的「支撐期」（腳骨高度 < 閾值且速度≈0）→ 鎖定該腳的世界座標 → 每幀以解析式雙骨 IK（大腿-小腿，膝蓋朝向用 pole vector）把腳拉回鎖定點 → 抬腳時以 0.1s 淡出 IK 權重 | 轉身、側移、變速時的「滑步」 |
| **骨盆高度補償** | 雙腳 IK 後若腿被拉長，骨盆下降補償 | 腳踩不到地或膝蓋過直 |
| **上半身瞄準** | 脊椎 2 節＋頸部分攤旋轉朝向玩家（各限 ±35°），在 mixer 更新後套用 | 「有在看你」的真人感，提升最大 |
| **舉盾** | 距離 < 8m 時左臂以 IK 把盾舉到胸前、朝向玩家 | 盾牌答案永遠看得到 |
| **受擊疊加** | 被打到的部位（盾/左肩/右肩）往後彈的 additive 旋轉 | 回饋知道打到哪 |

自行實作解析式雙骨 IK（約 80 行），不使用 `CCDIKSolver`（CCD 迭代較不穩、腿部易抖）。地板是平面，P2 不需要地形 raycast；未來加階梯/斜坡時再補 ground probe。

效能：距離 > 25m 的機器人關閉 IK、動畫降頻為隔幀更新；手機版關陰影。

### 1.5 答案面板：盾牌 + 雙肩徽章 ✅

```
        [ 7 × 8 = ? ]        ← 題目：Sprite，永遠面向玩家，懸浮頭頂
     ⬡54            ⬡63      ← 左右肩徽章（浮於肩甲前方 0.15m、略朝前傾）
        ┌────────┐
        │   56   │           ← 左前臂盾牌（最大面板）
        └────────┘
```

- 3 個選項**隨機分配**到盾／左肩／右肩，正確答案不固定在盾上。
- 徽章與盾牌掛在 `Socket_*` 骨上，隨動作移動；數字貼圖改用一張**數字 Atlas**（預先畫 0–200），不再每隻新建 CanvasTexture。
- **判定用隱形 hitbox**（比視覺大 20%，對小朋友友善）；打到身體其他部位 = 未命中，不扣分。
- 為了讓徽章在側面也看得清楚，徽章做成雙面＋發光外框；距離 > 18m 時數字自動放大 1.3 倍。

---

## 2. 排行榜 + 班級 + 暱稱（P1 首要）

### 2.1 前提
- GitHub Pages 只放靜態檔；前端程式碼與 anon key 公開 → 寫入一律走 Edge Function（service role），資料表對匿名只開讀取。
- 兒童使用：**只收暱稱與班級代碼**，不收真名、Email、生日；IP 只存雜湊。

### 2.2 進入遊戲流程（新版開始畫面）

```
開始畫面
 ├─ ① 暱稱規則提醒（輸入框上方常駐，首次造訪另跳一次說明視窗）
 ├─ ② 輸入暱稱（必填，1–10 字）
 │      └─ 停止輸入 400ms 後 → POST /check-nickname → 即時顯示 ✓ 或 ✗
 ├─ ③ 輸入班級代碼（選填；有填則即時驗證是否存在）
 ├─ ④ 選模式
 └─ ⑤ [開始遊戲]
        ├─ 暱稱 ✗ 或未驗證 → 按鈕停用，無法進入 ✅
        └─ POST /start-session { nickname, class_code?, mode }
               伺服器再驗一次（權威判定）→ 不通過回 422，停在開始畫面
               通過 → 回傳 { session_id, seed } → 進入遊戲
```

- 暱稱在**開局時就綁定 session**，結束後不用再輸入；Game Over 畫面直接顯示「已登錄排行榜，你是本週第 N 名／班上第 M 名」。
- 同一裝置記住上次的暱稱與班級代碼（localStorage），下次預填但仍會重新驗證。

**提醒文字（草稿）🔧**
> 📛 請取一個友善的暱稱
> ・不要用真實姓名（保護自己）
> ・不可以有髒話、罵人或讓人不舒服的字
> ・不符合規定的暱稱將無法進入遊戲

**被擋下時的訊息**：「這個暱稱不適合喔，請換一個友善的名字！」— **不顯示是哪個字被擋**（避免小朋友反覆測試詞庫）。

### 2.3 不雅暱稱判定（伺服器端，詞庫不公開）

| 步驟 | 處理 |
|---|---|
| 1. 正規化 | NFKC（全形→半形）、轉小寫、移除空白/標點/emoji/零寬字元 |
| 2. 繁簡統一 | 簡體轉繁體（OpenCC 對照表） |
| 3. 變體展開 | 英文 leetspeak（`@→a`、`0→o`、`1→i`…）、注音與拼音常見寫法、重複字壓縮（`幹幹幹`→`幹`） |
| 4. 比對 | `banned_words` 表（子字串比對）→ 命中則擋，**除非**整個暱稱在 `allowed_words` 白名單（處理誤判，例如含「幹」的「幹勁」） |
| 5. 其他規則 | 純數字、像電話號碼/身分證格式、含網址 → 一律擋 |

- 詞庫存在資料表，可在 Supabase 後台直接增修，**不需重新部署**。
- 詞庫不下載到前端（否則等於把髒話清單送給小朋友），前端只呼叫 `/check-nickname`。
- 速率限制：同一 IP 每分鐘最多 20 次檢查。
- 🔧 初始詞庫來源：建議以開源中文敏感詞庫為底，再由你篩選出「兒童不宜」部分（政治類詞彙可不納入）。

**離線時** 🔧（建議）：無法驗證暱稱 → 可以用「訪客模式」遊玩，但不上傳成績、不顯示在排行榜。

### 2.4 班級代碼設計

| 項目 | 設計 |
|---|---|
| 格式 | 6 碼英數，排除易混字元（0/O、1/I/L），例如 `K7M3QX` |
| 建立方式 | 🔧 P1：由你在 Supabase 後台（或一支小腳本）建立並發給老師；P3：老師自助後台 |
| 有效期 | 每學期到期（`expires_at`），過期後代碼失效、舊成績保留 |
| 排行榜 | 開始畫面填了代碼 → 排行榜多一個「我的班級」頁籤 |
| 隱私 | 班級表只存「顯示名稱」（例如「三年二班」），不存學校全名與老師姓名 🔧 |

### 2.5 資料表（Supabase / Postgres）

```sql
-- supabase/migrations/0001_init.sql

-- 班級
create table public.classes (
  code        text primary key check (code ~ '^[A-HJ-KM-NP-Z2-9]{6}$'),
  label       text not null check (char_length(label) between 1 and 20),
  is_active   boolean not null default true,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

-- 暱稱詞庫（不對外開放）
create table public.banned_words  (word text primary key, category text, created_at timestamptz default now());
create table public.allowed_words (word text primary key, created_at timestamptz default now());

-- 遊戲場次：開局時建立，暱稱在此綁定
create table public.game_sessions (
  id          uuid primary key default gen_random_uuid(),
  seed        bigint      not null,
  mode        text        not null check (mode in ('addsub','mul','mixed')),
  nickname    text        not null check (char_length(nickname) between 1 and 10),
  class_code  text        references public.classes(code),
  started_at  timestamptz not null default now(),
  status      text        not null default 'active'
              check (status in ('active','submitted','rejected','expired')),
  reject_reason text,
  ip_hash     text
);

-- 成績：只由 submit-score 寫入
create table public.scores (
  id          bigint generated always as identity primary key,
  session_id  uuid        not null unique references public.game_sessions(id),
  nickname    text        not null,
  mode        text        not null,
  class_code  text        references public.classes(code),
  score       integer     not null check (score >= 0),
  wave        smallint    not null check (wave >= 1),
  solved      smallint    not null,
  wrong       smallint    not null,
  duration_ms integer     not null,
  is_hidden   boolean     not null default false,
  created_at  timestamptz not null default now()
);

create index scores_mode_score_idx  on public.scores (mode, score desc) where not is_hidden;
create index scores_class_score_idx on public.scores (class_code, score desc) where not is_hidden;
create index scores_created_idx     on public.scores (created_at desc);

-- RLS：全部開啟；anon 只能讀「可見成績」與「有效班級的名稱」
alter table public.classes        enable row level security;
alter table public.banned_words   enable row level security;
alter table public.allowed_words  enable row level security;
alter table public.game_sessions  enable row level security;
alter table public.scores         enable row level security;

create policy "anon read visible scores" on public.scores
  for select to anon using (not is_hidden);

-- 班級：不開放直接 select（避免列舉所有班級代碼），驗證走 Edge Function

-- 週榜 view（全站／班級共用，前端再加 where）
create view public.leaderboard_weekly with (security_invoker = true) as
  select nickname, score, wave, mode, class_code, created_at
  from public.scores
  where not is_hidden and created_at >= date_trunc('week', now() at time zone 'Asia/Taipei');
```

### 2.6 Edge Functions

| 端點 | 輸入 | 輸出 | 驗證 / 限制 |
|---|---|---|---|
| `POST /check-nickname` | `{ nickname }` | `{ ok }` | 詞庫判定；每 IP 每分鐘 20 次 |
| `POST /check-class` | `{ code }` | `{ ok, label? }` | 存在、啟用、未過期；每 IP 每分鐘 10 次（防猜碼） |
| `POST /start-session` | `{ nickname, class_code?, mode }` | `{ session_id, seed }` 或 422 | **再次**驗證暱稱與班級；每 IP 每分鐘 10 次 |
| `POST /submit-score` | `{ session_id, events[] }` | `{ ok, score, rank_week, rank_class? }` | 重播驗證（見 2.7）；每 session 一次；2 小時內有效 |
| 讀取 | supabase-js 查 `leaderboard_weekly` / `scores` | — | RLS 唯讀 |

### 2.7 種子 + 事件重播 ✅

1. 前端將 `Math.random()` 改為 `mulberry32(seed)`；**第 k 隻機器人的題目 = `generateProblem(hash(seed, k), mode, waveOf(k))`**，與生成順序、幀率無關。
2. 遊戲中記錄事件：`{ k, v, t }`（第 k 隻、射中的數值、距開局毫秒）與 `{ k, c: 1, t }`（被撞）。
3. `submit-score` 用**同一份** `problems.ts` / `scoring.ts` 重播，自行算出 score / wave / hp。
4. 拒絕條件：
   - 事件時間非遞增，或最後事件 > (伺服器時間 − started_at) + 5s
   - 同一機器人答對兩次、對不存在的 k 作答
   - 兩次答對間隔 < 350ms
   - 重播中 hp 已歸零後仍有事件
   - session 非 `active` 或超過 2 小時
5. 被拒的 session 標記 `rejected` 並記錄原因（後台可查），前端只顯示「成績上傳失敗」。

`problems.ts`、`scoring.ts`、`rng.ts` 放在 `shared/`，前端與 Edge Function 共用，並用 Vitest 鎖住「相同種子＋事件 → 相同分數」。

### 2.8 前端 Service 層

```js
// src/services/leaderboard/index.js
// interface LeaderboardService {
//   checkNickname(name)            → { ok }
//   checkClass(code)               → { ok, label }
//   startSession({ nickname, classCode, mode }) → { sessionId, seed } | throws NicknameRejected
//   submit(sessionId, events)      → { score, rankWeek, rankClass }
//   top({ scope: 'week'|'all'|'class', mode, classCode, limit })
// }
```
- `SupabaseLeaderboard`：正式環境。
- `GuestLeaderboard`：離線／訪客模式，只存本機、不上傳。
- 原本 4 筆示範資料只在「空榜」時顯示，標註「示範」。

排行榜 UI：頁籤「本週／總榜／我的班級」＋ 模式篩選；Game Over 顯示名次。

### 2.9 金鑰與部署
- `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`：公開等級，存 GitHub Actions Secrets，建置時注入。
- `SUPABASE_SERVICE_ROLE_KEY`、`IP_HASH_SALT`：只在 Edge Function 環境變數，**絕不進 repo**。
- `keepalive.yml`：每日讀取一次，避免免費專案 7 天無流量暫停。

---

## 3. Repo 結構

```
math-fps/
├─ index.html
├─ vite.config.js
├─ shared/              ← 前端與 Edge Function 共用（TS）
│  ├─ rng.ts  problems.ts  scoring.ts  waves.ts
├─ src/
│  ├─ main.js
│  ├─ core/        state.js, events-log.js
│  ├─ entities/robot/  RobotFactory.js, RobotBrain.js(狀態機), RobotAnimator.js(mixer)
│  │                   ik/TwoBoneIK.js, ik/FootLock.js, ik/AimRig.js
│  ├─ entities/    player.js
│  ├─ render/      arena.js, gun.js, fx.js(InstancedMesh), numberAtlas.js
│  ├─ audio/       SoundEngine.js
│  ├─ ui/          start-screen.js(暱稱/班級驗證), hud.js, overlays.js, leaderboard.js
│  └─ services/leaderboard/  index.js, supabase.js, guest.js
├─ public/models/  robot.glb（Draco）
├─ assets-src/     robot.blend + CREDITS.md（CC0 素材來源紀錄）
├─ supabase/
│  ├─ migrations/0001_init.sql, 0002_seed_banned_words.sql
│  └─ functions/   check-nickname/, check-class/, start-session/, submit-score/, _shared/
├─ tests/          scoring.test.ts, problems.test.ts, nickname.test.ts
└─ .github/workflows/  deploy.yml, keepalive.yml
```

---

## 4. 路線圖

| 階段 | 內容 | 驗收標準 |
|---|---|---|
| **P0 移植地基** | 拆檔 + Vite + Three r16x + GitHub Pages；修 bug 1–4；seeded RNG；事件紀錄 | 線上可玩、行為與現版一致 |
| **P1 排行榜（首要）** | Supabase schema、4 支 Edge Function、新開始畫面（提醒＋暱稱/班級即時驗證）、重播驗證、週榜/總榜/班級榜 | 不雅暱稱無法開局；竄改分數會被拒；重新整理後成績仍在 |
| P2 機器人 | CC0 模型機甲化、動作狀態機、步伐貼地 IK、上半身瞄準、盾牌＋雙肩徽章、dispose/Instancing | 無明顯滑步；中階手機 ≥ 45 fps（4 隻同屏） |
| P3 教學 | 常見錯誤型選項、老師後台（建班、看各題型答對率）、難度自適應 | 老師可自助建班 |

---

## 5. 實作紀錄

- **P0、P1 已完成**（分支 `claude/p0-p1-port`）。部署步驟見 README，管理方式見 docs/ADMIN.md。
- 實作時的調整：
  - 4 支 API 合併成**一支** Edge Function `api`（4 條路由），部署與維護較簡單。
  - 排行榜改由 API 讀取，不開放瀏覽器直接查資料表，避免外人看到所有班級代碼。
  - 加入**射擊冷卻 0.25 秒**，讓伺服器的「射擊間隔」檢查不會誤判正常玩家，也避免亂按猜答案。
  - 排行榜顯示「每人最佳成績」；同暱稱在總榜視為同一人。
  - 修正另一個既有問題：過關後 1.4 秒內暫停，下一波永遠不會開始。
  - 按 ESC 釋放滑鼠時自動暫停。
- **P2 已完成**（分支 `claude/p2-robots`）：
  - 人形機甲骨架以程式建模（髖、脊椎、胸、頸、頭、雙臂、雙腿），兩種配色；之後可換成 Quaternius CC0 模型，動作系統不用改。
  - 動作狀態機：出場 → 前進 ⇄ 側移 → 受擊 / 倒下 / 撞到玩家。
  - 步伐貼地：腳踩在世界座標上不滑動，雙骨 IK 擺腿；跑越快步頻越快、重心越低，腳不會伸不到地。
  - 上半身轉向玩家（分散在脊椎、胸、頸）；左手以 IK 舉盾。
  - 答案放在盾牌與雙肩徽章上，隨胸口朝向；遠處自動放大 1.3 倍；命中判定框比外觀大約 20%。
  - 答錯會讓機器人被擊退、對應答案閃動；答對時倒下並出現光柱。
- **P3 已完成**（分支 `claude/p3-teaching`）：
  - 錯誤選項改為常見錯誤型：進位忘記加、借位錯誤（大減小）、看錯運算符號、九九乘法相鄰答案、十位算錯、差一；不夠時才用隨機近似值。答錯時遊戲顯示對應的小提示。
  - 難度自適應：一波答對率 ≥ 90% 且沒被撞到 → 下一波難一級；< 60% → 簡單一級；範圍 ±2 級。只在波次之間調整，伺服器重播結果相同。
  - 每場成績附上教學統計（各題型答對／答錯／漏答、各類錯誤次數、最後難度），存在 `scores.stats`。
  - 老師專區 `teacher.html`：老師自助建班（班級名稱經過不雅字詞過濾，可選擇要求邀請碼），取得班級代碼與管理碼（只存 SHA-256）；報表有各題型答對率、常見錯誤與教學建議、需要關心的學生、學生明細、CSV 下載、列印、停用／延長班級。
  - 規則版本號：出題規則改變時，舊網頁開局會被要求重新整理，避免成績因題目不同被拒絕。
  - 順手修正原版的回饋文字沒有置中的問題。
