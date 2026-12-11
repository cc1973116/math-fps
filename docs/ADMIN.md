# 管理手冊

以下 SQL 都在 Supabase 後台的 **SQL Editor** 執行。

## 班級代碼

老師可以在**老師專區**（`https://<帳號>.github.io/math-fps/teacher.html`）自己建立班級，拿到班級代碼與管理碼，不需要管理員處理。

想限制只有你認識的老師能建班：在 Supabase 後台 → Edge Functions → Secrets 新增 `TEACHER_INVITE_CODE`（任意文字，例如 `Spring2027`），再把邀請碼告訴老師。不分大小寫。拿掉這個 Secret 就恢復成任何人都能建班。

管理員也可以手動建立（代碼自動產生 6 碼，不含 0/O、1/I/L 等易混淆字元）：

```sql
select create_class('三年二班', '2027-01-31');
-- 回傳例如 K7M3QX，交給老師
```

手動建立的班級沒有管理碼。要讓老師用老師專區看報表，或老師忘記管理碼時，產生一組新的管理碼（舊的立刻失效）：

```sql
select reset_teacher_key('K7M3QX');
-- 回傳例如 H9C49-FSV28，只會顯示這一次，請交給老師
```

查看所有班級（`created_via` 為 `teacher` 表示老師自己建立的）：

```sql
select code, label, is_active, expires_at, created_via from classes order by created_at desc;
```

老師建立了不當的班級名稱時，可以改名或停用：

```sql
update classes set label = '四年一班' where code = 'K7M3QX';
update classes set is_active = false where code = 'K7M3QX';
```

停用或延長班級：

```sql
update classes set is_active = false where code = 'K7M3QX';
update classes set expires_at = '2027-07-31' where code = 'K7M3QX';
```

班級停用或過期後，代碼無法再用來開局，但已有的成績會保留。

## 不雅暱稱詞庫

**新增或移除詞彙（立即生效，最多 5 分鐘快取）：**

```sql
insert into banned_words (word, source) values ('新的詞', 'manual') on conflict do nothing;
delete from banned_words where word = '要移除的詞';
```

**白名單**（被誤擋的一般詞彙，例如「幹勁」「餅乾」）：

```sql
insert into allowed_words (word) values ('樹幹') on conflict do nothing;
```

比對規則：繁簡體、全半形視為相同，忽略空白與符號，也會辨識 `f*u*c*k`、`sh1t`、「幹幹幹」這類變形。
英文 4 個字母以下的詞（例如 `ass`）只在完整單字時才會擋，避免誤擋 `class`、`pass`。

**也可以改檔案再重新部署**：編輯 `wordlists/` 下的檔案 → 執行 `npm run words:seed` → 執行 **Deploy Supabase** workflow。

| 檔案 | 用途 |
|---|---|
| `ldnoobw-zh.txt`、`ldnoobw-en.txt` | 開源詞庫原檔（勿直接修改） |
| `custom-tw.txt` | 台灣常見用語補充 |
| `excluded.txt` | 從開源詞庫中排除的詞（容易誤擋一般暱稱），附原因 |
| `allowed.txt` | 白名單 |

## 隱藏不當成績

排行榜成績**永久保留**。若有需要下架單筆成績：

```sql
select id, nickname, score, class_code, created_at from scores where nickname like '%關鍵字%';
update scores set is_hidden = true where id = 123;
```

## 查看被拒絕的成績

```sql
select nickname, mode, reject_reason, started_at
from game_sessions where status = 'rejected' order by started_at desc limit 50;
```

`reject_reason` 範例：`bad_value@3`（第 4 筆紀錄的答案不在選項中）、`too_fast@10`（射擊太快）、`clock_mismatch`（遊戲時間比實際經過時間長）。
