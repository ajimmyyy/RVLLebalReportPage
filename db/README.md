# PostgreSQL 資料庫

本機開發庫為 `rvl_label`，位於 `127.0.0.1:55432`。可攜版執行檔及資料目錄位於已排除版本控制的 `.local-db/`。請從專案根目錄執行下列 PowerShell 指令。

連線與驗證：

```powershell
$db = (Get-Content -Raw -Encoding UTF8 (Join-Path $env:LOCALAPPDATA 'RVLLabel/settings.json') | ConvertFrom-Json).database
$env:PGHOST=$db.host
$env:PGPORT=$db.port
$env:PGDATABASE=$db.database
$env:PGUSER=$db.user
$env:PGPASSWORD=$db.password
$env:PGCLIENTENCODING = 'UTF8'
$pgArgs = @('-X','-v','ON_ERROR_STOP=1')
& ./.local-db/pgsql/bin/psql.exe @pgArgs -f db/verify.sql
```

測試以交易執行並回滾。需要互動查詢時可執行同一條 psql 指令並省略 `-f db/verify.sql`。

停止與再次啟動：

```powershell
& ./.local-db/pgsql/bin/pg_ctl.exe -D .local-db/data -w stop
& ./.local-db/pgsql/bin/pg_ctl.exe -D .local-db/data -l .local-db/server.log -o '-h 127.0.0.1 -p 55432' -w start
```

在其他 PostgreSQL 17 主機上，先以 `createdb rvl_label` 建立空庫，再以 UTF-8 連線執行 `psql -X -v ON_ERROR_STOP=1 -d rvl_label -f db/001_initial.sql`。遷移成功會寫入 schema_migrations 的版本 1，只需套用一次。

後端驗證 Google 身分後，以 google_sub 查找或建立 administrators 紀錄。每次寫入工作或人員時，須在交易內先以參數化查詢 `SELECT set_config('rvl.actor_id', $1, true)` 帶入該管理員 ID；異動原因可用相同方式設定 rvl.reason。更新以 `WHERE id = $1 AND version = $2` 限制已讀版本，回傳零列時由 API 提示衝突。觸發器會在同一交易更新版本、時間、操作者及異動歷史。
