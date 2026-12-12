# Docker 部署指南

Compose 啟動 PostgreSQL 17、執行資料庫遷移，再啟動提供 React 前端與 Fastify API 的應用程式。資料保存在 `db-data` 磁碟區。套用 `compose.lan.yaml` 後，Nginx 也在 Compose 內執行。只有 HTTPS 入口發佈到指定的有線 IP，應用程式與 PostgreSQL 透過 Compose 內部網路存取。 [Compose 啟動順序](https://docs.docker.com/compose/how-tos/startup-order/)

## 準備帳號和資料庫設定

在安裝 Docker Engine 與 Docker Compose v2.24.4 以上版本的 Linux 主機上，從儲存庫根目錄執行下列指令。複製環境範例後，編輯 `.env`，填入 Google 網頁應用程式的 Client ID 與允許登入的管理員電子郵件。多個電子郵件以逗號分隔。

```sh
cp compose.env.example .env
```

暫時免登入時，在 `.env` 設定 `GOOGLE_LOGIN_REQUIRED=false`，並依下方啟動指令重新建置及啟動服務。能連到網站的人都可以讀寫資料，異動會記在「免登入使用者」名下。恢復 Google 登入時，將設定改回 `true`，沿用原本的 Compose 檔案並執行 `docker compose up -d --no-deps --wait app` 重新建立應用容器。

在 `RVL_PRIVATE_DIR` 指定的儲存庫外目錄準備 `postgres-password` 和 `app-db-password`。以下指令適用於全新磁碟區，請以能寫入該目錄的部署帳號執行，並依 `.env` 調整路徑。部署到既有磁碟區時，使用既有的 `postgres` 和 `rvl_app` 角色密碼。

```sh
export RVL_PRIVATE_DIR=/srv/rvl-private
umask 077
install -d -m 0700 "$RVL_PRIVATE_DIR"
openssl rand -hex 32 > "$RVL_PRIVATE_DIR/postgres-password"
openssl rand -hex 32 > "$RVL_PRIVATE_DIR/app-db-password"
chmod 0444 "$RVL_PRIVATE_DIR/postgres-password" "$RVL_PRIVATE_DIR/app-db-password"
```

私有目錄的權限限制主機上的存取，密碼檔須能由掛載它的容器使用者讀取。資料庫首次啟動時建立 `rvl_label` 資料庫和一般登入角色 `rvl_app`。應用程式和遷移服務使用該角色。 [PostgreSQL 官方映像](https://hub.docker.com/_/postgres)

## 有線區網與 HTTPS

在 `.env` 設定以下變數。

| 變數 | 用途 |
| --- | --- |
| `RVL_LAN_IP` | 主機的有線 IPv4。這臺主機目前是 `140.124.181.175` |
| `RVL_CLIENT_CIDR` | 允許連線的來源網段。同一個有線網段可填 `140.124.181.0/24`。若只允許一臺，可用對方 IP 加上 `/32` |
| `RVL_SITE_HOST` | 使用者開啟網站時輸入的完整網域名稱 |
| `RVL_TLS_CERT`、`RVL_TLS_KEY` | 主機上的憑證鏈和私鑰 PEM 檔案絕對路徑 |
| `RVL_HTTPS_PORT` | HTTPS 主機連接埠，預設 `443` |

讓區網 DNS 將網域解析到有線 IP。只測一臺電腦時，也可在那臺電腦的 hosts 檔指定相同對應。憑證須包含該網域，並受瀏覽器信任。

在 Google Cloud 將管理員實際使用的 HTTPS 來源加入「已授權的 JavaScript 來源」，包含協定、網域以及有使用的非預設連接埠。若 OAuth 同意畫面仍處於測試狀態，請確認管理員在測試名單內。瀏覽器及應用容器都需要連線到 Google。 [Google 登入設定](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

正式部署保留 `COOKIE_SECURE=true`。Nginx 已為 `/api/events` 停用代理緩衝及快取。使用單一 app 容器，工作階段和即時通知都存在該程序的記憶體中，重啟後需重新登入。 [Nginx 代理設定](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

## 啟動與驗證

以下命令使用兩份 Compose 設定。後續備份、升級、還原和停止服務也應在同一個 shell 內沿用 `COMPOSE_FILE`。

```sh
export COMPOSE_FILE=compose.yaml:compose.lan.yaml
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps -a
docker compose exec -T proxy nginx -t
```

`migrate` 成功後會以狀態碼 0 結束，已套用的遷移會略過。從允許的有線電腦開啟網站的 HTTPS 網址，並確認 `/api/health` 回傳 `{"ok":true}`。若啟動失敗，可查看各容器記錄。

```sh
docker compose logs --tail=100 db migrate app proxy
```

## 備份與升級

將備份保存在儲存庫外的受限目錄。備份成功後再將暫存檔改成正式檔名。

```sh
umask 077
backup="${RVL_PRIVATE_DIR}/rvl_label-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db pg_dump -U postgres -d rvl_label -Fc > "$backup.partial" &&
  mv "$backup.partial" "$backup"
```

升級時先停止 app 以暫停寫入，再完成資料庫備份。取得新版程式碼後，由 Compose 套用缺少的遷移並重新建置 app。可查詢已完成的遷移版本。

```sh
docker compose stop app
# 先完成上方備份，再更新程式碼
docker compose run --rm migrate
docker compose up -d --build --wait
docker compose exec -T db psql -X -U postgres -d rvl_label \
  -c 'SELECT version FROM schema_migrations ORDER BY version'
```

## 還原與驗收

遷移主機時，先在新主機啟動資料庫服務，讓它建立空資料庫與應用角色。以備份還原後，再啟動完整服務，從備份原有版本接續遷移。

```sh
docker compose up -d --wait db
docker compose exec -T db pg_restore -U postgres -d rvl_label \
  --no-owner --no-privileges --role=rvl_app --exit-on-error < "$backup"
docker compose up -d --build --wait
```

若要先演練還原，可使用獨立的空資料庫。

```sh
docker compose exec -T db createdb -U postgres -O rvl_app rvl_restore
docker compose exec -T db pg_restore -U postgres -d rvl_restore \
  --no-owner --no-privileges --role=rvl_app --exit-on-error < "$backup"
docker compose exec -T db psql -X -U postgres -d rvl_restore \
  -c 'SELECT version FROM schema_migrations ORDER BY version' \
  -c 'SELECT count(*) AS tasks FROM tasks' \
  -c 'SELECT count(*) AS annotators FROM annotators' \
  -c 'SELECT count(*) AS history FROM change_history'
```

部署後，從實際 HTTPS 網址確認首頁能載入、授權管理員能登入，並用兩個瀏覽器確認工作異動會即時同步。`docker compose stop` 可停止服務並保留資料磁碟區。
