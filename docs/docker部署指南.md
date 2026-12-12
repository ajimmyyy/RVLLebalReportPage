# Docker 部署指南

本指南以一台 Linux 區網主機、Docker Engine 與 Compose v2 為例。Fastify 同時提供 React 前端及 API，PostgreSQL 17 使用持久磁碟區，主機上的 Nginx 提供 HTTPS。使用者瀏覽器與應用容器都需能存取 Google 登入服務。

```text
區網瀏覽器 ── HTTPS ── Nginx ── 127.0.0.1:3000 ── app ── Compose 網路 ── db:5432
```

以下是可複製的部署範例。從儲存庫根目錄執行 Compose 指令。先確認 `docker version`、`docker compose version`，並準備一個由區網 DNS 解析到部署主機的網域，以及客戶端信任的 TLS 憑證。

## 建置檔案

在儲存庫根目錄建立 `.dockerignore`，以白名單限制送往建置器的檔案。

```dockerignore
**
!Dockerfile
!package.json
!package-lock.json
!api/
!api/*.js
!web/
!web/*.html
!web/*.ts
!web/*.tsx
!web/*.css
!web/tsconfig.json
```

在同一位置建立 `Dockerfile`。第一階段編譯前端，執行階段只安裝正式相依套件。

```dockerfile
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY web/ ./web/
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY api/*.js ./api/
COPY --from=build /app/web/dist/ ./web/dist/
USER node
EXPOSE 3000
CMD ["node", "api/server.js"]
```

建立 `compose.yaml`。PostgreSQL 的 5432 只在容器網路內提供，應用程式的 3000 只綁定主機 loopback。Compose 的健康檢查等待 PostgreSQL 可連線，資料庫初始化與遷移則由下方指令執行。 [Compose 啟動順序](https://docs.docker.com/compose/how-tos/startup-order/) · [PostgreSQL 官方映像](https://hub.docker.com/_/postgres)

```yaml
name: rvl-label
services:
  db:
    image: postgres:17-bookworm
    restart: unless-stopped
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD_FILE: /run/secrets/postgres-password
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "postgres"]
      interval: 5s
      timeout: 3s
      retries: 20
    volumes:
      - db-data:/var/lib/postgresql/data
      - ./db:/migrations:ro
      - type: bind
        source: ${RVL_PRIVATE_DIR:?請設定 RVL_PRIVATE_DIR}/postgres-password
        target: /run/secrets/postgres-password
        read_only: true
        bind:
          create_host_path: false

  app:
    build: .
    restart: unless-stopped
    environment:
      HOST: "0.0.0.0"
      PORT: "3000"
      RVL_CONFIG_PATH: /run/secrets/settings.json
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - type: bind
        source: ${RVL_PRIVATE_DIR:?請設定 RVL_PRIVATE_DIR}/settings.json
        target: /run/secrets/settings.json
        read_only: true
        bind:
          create_host_path: false

volumes:
  db-data:
```

## 主機私有配置

將 `RVL_PRIVATE_DIR` 指向儲存庫外的受限目錄。每次開啟維護 shell 時都須載入此環境變數，或由主機服務設定固定路徑。Compose 檔和 Dockerfile 可納入版本控制，實際配置、密碼、憑證私鑰與備份保留在儲存庫外。

```sh
export RVL_PRIVATE_DIR=/srv/rvl-private
```

在此目錄建立以下兩個檔案。設定主機權限，讓建置無需讀取它們，且只有部署管理者及各自容器的執行帳號具備必要存取權。容器以唯讀方式掛載，應用使用映像內的 `node` 使用者。若主機有 UID 對映或 SELinux，需在部署時確認容器能讀取對應檔案。

| 檔案 | 內容 |
| --- | --- |
| `postgres-password` | 一行 PostgreSQL 管理員密碼，供新磁碟區首次初始化 |
| `settings.json` | Google 網頁用戶端 ID、管理員郵件清單與應用資料庫連線資料 |

`settings.json` 格式如下。以實際設定替換佔位文字，應用資料庫角色使用獨立密碼。

```json
{
  "googleClientId": "填入Google網頁應用程式用戶端ID",
  "adminEmails": ["admin@example.invalid"],
  "database": {
    "host": "db",
    "port": 5432,
    "database": "rvl_label",
    "user": "rvl_app",
    "password": "填入應用資料庫角色密碼"
  }
}
```

在 Google Cloud 設定「網頁應用程式」用戶端，把管理員實際使用的 HTTPS 網站來源加入「已授權的 JavaScript 來源」，包括 scheme、網域及非預設連接埠。本站使用 Google 按鈕的 JavaScript callback，不需新增 OAuth 回呼路徑或 Client Secret。若同意畫面處於測試狀態，也確認帳號符合該專案的存取設定。 [Google Identity Services 設定](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## 首次部署

先檢查 Compose 設定，然後只啟動資料庫。

```sh
docker compose config --quiet
docker compose up -d --wait db
docker compose exec db psql -X -U postgres -d postgres
```

在 psql 建立應用角色與空資料庫。執行 \password 時輸入兩次與私有配置相同的應用密碼。

```sql
CREATE ROLE rvl_app LOGIN;
\password rvl_app
CREATE DATABASE rvl_label OWNER rvl_app;
\q
```

以下指令只用於新建空庫。逐一套用版本化遷移，任何檔案失敗都會終止。各 SQL 檔包含自己的交易。

```sh
docker compose exec -T db sh -ec '
  for file in /migrations/[0-9][0-9][0-9]_*.sql; do
    psql -X -v ON_ERROR_STOP=1 -U postgres -d rvl_label \
      -c "SET ROLE rvl_app" -f "$file"
  done
  psql -X -v ON_ERROR_STOP=1 -U postgres -d rvl_label \
    -c "SET ROLE rvl_app" -f /migrations/verify.sql
'
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
```

目前正式版啟動需要遷移版本 6。健康端點預期回應 `{"ok":true}`。

## HTTPS 與即時同步

以下設定放入主機 Nginx 的設定目錄。替換範例網域與憑證路徑，依主機防火牆將 443 限定於需使用服務的區網。使用同一個 HTTPS 網址提供首頁、登入、API 與 SSE，以便共用 Cookie。SSE 路徑停用代理回應緩衝與快取，逾時保留高於服務約 15 秒的心跳間隔。 [Nginx 代理設定](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

```nginx
server {
    listen 443 ssl;
    server_name label.example.org;
    ssl_certificate     /etc/nginx/tls/label-fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/label-key.pem;

    add_header Cross-Origin-Opener-Policy same-origin-allow-popups always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location = /api/events {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 75s;
    }
}
```

先用 `nginx -t` 檢查設定，再依主機的服務管理方式重新載入 Nginx。開啟實際 HTTPS 站址並用允許清單內的帳號登入。保留預設 Secure Cookie。現行版本的工作階段與 SSE 訂閱存在應用程式記憶體中，部署一個 app 容器即可。重啟後管理員須重新登入。

## 既有資料、升級與備份

日常備份輸出至有權限管控且位於儲存庫外的目錄。先寫到暫存檔，備份指令成功後再改成正式檔名。

```sh
umask 077
backup="${RVL_PRIVATE_DIR}/rvl_label-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T db pg_dump -U postgres -d rvl_label -Fc > "$backup.partial" &&
  mv "$backup.partial" "$backup"
```

升級前先備份、確認目前 `schema_migrations` 版本並停止 app。只依序執行尚未套用的 SQL 檔，核對版本後重新建置 app。以下為 6 升至 7 的例子。遷移 007 依台北時區將既有開始標註時間轉成日期。

```sh
docker compose stop app
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d rvl_label \
  -c 'SELECT version FROM schema_migrations ORDER BY version'
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d rvl_label \
  -c 'SET ROLE rvl_app' -f /migrations/007_start_date.sql
docker compose up -d --build app
```

搬移既有 PostgreSQL 17 資料時，使用來源資料庫的 `pg_dump -Fc` 備份。目標只建立角色與空資料庫，再還原備份。從備份接續的遷移依備份內的 `schema_migrations` 決定。

還原演練先建立隔離的空庫 `rvl_restore`，確認版本、工作、人員與異動歷史，正式切換前另行核對資料量。以下例子使用上方的 `$backup`。

```sh
docker compose exec -T db createdb -U postgres -O rvl_app rvl_restore
docker compose exec -T db pg_restore -U postgres -d rvl_restore \
  --no-owner --no-privileges --role=rvl_app --exit-on-error < "$backup"
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d rvl_restore \
  -c 'SELECT version FROM schema_migrations ORDER BY version' \
  -c 'SELECT count(*) AS tasks FROM tasks' \
  -c 'SELECT count(*) AS annotators FROM annotators' \
  -c 'SELECT count(*) AS history FROM change_history'
```

`docker compose stop` 可停止服務並保留磁碟區。`docker compose down -v` 會刪除資料庫磁碟區，僅適用於明確決定清除資料時。

## 部署驗收

- 服務健康檢查成功，經 HTTPS 開啟首頁及靜態資源。
- 三位授權管理員可登入。未登入請求工作、人員、歷史或 SSE 端點收到 `401`。
- 以三台區網電腦驗證指派、拖曳、完工與同步，並抽測同筆編輯衝突及斷線重連。
- 以代表性資料量確認同步延遲達到計畫目標，並實際完成備份還原演練。
- 使用 `docker compose logs --tail=100 app db` 檢查部署狀態，配置檔、私鑰與備份僅存在受限目錄。
