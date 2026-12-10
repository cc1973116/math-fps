# 管理手冊

以下 SQL 都在 Supabase 後台的 **SQL Editor** 執行。

## 班級代碼

建立班級（代碼自動產生 6 碼，不含 0/O、1/I/L 等易混淆字元）：

```sql
select create_class('三年二班', '2027-01-31');
-- 回傳例如 K7M3QX，交給老師
```

查看所有班級：

```sql
select code, label, is_active, expires_at from classes order by created_at desc;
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
