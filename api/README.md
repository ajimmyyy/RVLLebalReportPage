# RVL 管理 API

啟動服務後，從瀏覽器開啟服務根網址即可進入共用工作空間。工作看板、資料管理及人員管理共用 Google 登入、API 儲存、SSE 通知及重連校正。開啟中的表單會保留輸入並提示版本衝突。

後端使用 Node.js 22、Fastify 與 PostgreSQL 17。所有管理員權限相同，正式登入驗證 Google ID token，並核對設定的管理員郵件清單。

## 本機啟動

本機配置檔位於 %LOCALAPPDATA%\RVLLabel\settings.json，亦可用 RVL_CONFIG_PATH 指向部署主機上的私有檔案。JSON 欄位包括 googleClientId、adminEmails（陣列）及 database（host、port、database、user、password）。請將實際配置檔保存在儲存庫之外。環境變數可覆寫對應設定。於專案根目錄執行。首次安裝套件使用 `npm ci`。本機既有開發庫已套用 db/001_initial.sql 、db/002_api_requests.sql 、db/003_deadline_date.sql 、db/004_review_states.sql 、db/005_completion_date.sql 與 db/006_completion_itri.sql。其他空庫需依序執行這六份 SQL。

```powershell
& .local-db/node-v22.22.0-win-x64/node.exe api/server.js
```

初次啟動或修改前端後，請先執行 `npm run build`，由 API 提供 `web/dist` 的前端產物。使用系統 Node.js 時可執行 `npm start`，它會先建置前端。預設位址為 `http://127.0.0.1:3000`，HOST 與 PORT 可覆寫。正式使用時由同來源 HTTPS 反向代理轉送 API，包括 SSE 串流。Cookie 預設 Secure，純 HTTP 開發時可設定 COOKIE_SECURE=false。

## HTTP 介面

請求與回應使用 JSON，登入後以 rvl_session Cookie 傳遞身分。登入工作階段有效八小時，服務重啟後需重新登入。

| 方法與路徑 | 用途 |
| --- | --- |
| GET /api/health | 檢查 API 與資料庫連線 |
| POST /api/session | 傳入 credential（Google ID token），成功回傳管理員資訊與 Cookie |
| GET、DELETE /api/session | 目前管理員、登出 |
| GET、POST /api/annotators | 列出、新增人員 |
| GET、PATCH /api/annotators/:id | 讀取、修改人員 |
| GET、POST /api/tasks | 列出、新增工作 |
| GET、PATCH /api/tasks/:id | 讀取、修改一般欄位 |
| POST /api/tasks/:id/transitions | 傳入 status、version 與目的狀態必要欄位 |
| GET /api/tasks/:id/history | 依寫入順序回傳操作人、原因與前後值 |
| GET /api/events | SSE，連線收到 ready，提交後收到 change |

新增人員需提供 name、student_number、email。新增工作需提供 batch、三位字串 rank 與整數 quantity。清單回傳 JSON 陣列，詳情、新增及修改回傳單筆紀錄。欄位採資料庫的 snake_case 命名。bigint ID、version 與 PostgreSQL numeric 工時在回應中為字串，送出工時時使用 JSON 數值。

工作狀態依序為 backlog、active、review、done。指派可從一般 PATCH 提交 annotator_id 與 deadline，同一交易內自動開始。deadline 使用 YYYY-MM-DD；其餘日期時間建議傳含時區的 ISO 8601。移入完成時，API 自動設定 ITRI檢查並清空檢查結果。

```json
{"version":"3","status":"done","total_hours":3}
```

每次更新須提供上次讀取的 version。衝突回傳 409 與 currentVersion，請重新取得詳情再編輯。反向移動可選填 reason。重送同一寫入操作可帶相同 Idempotency-Key 與相同 JSON 請求，成功結果由資料庫保存；不同操作共用相同鍵回傳 409。SSE change 含 entity、id、version，客戶端依事件重新讀取紀錄。重連收到 ready 時重新讀清單以取得斷線期間的變更。SSE 與工作階段採單一應用程序部署。

新增成功為 201，查詢及更新成功為 200，登出成功為 204。錯誤回傳含 error 的 JSON，401 為需登入，403 為無管理員資格，404 為找不到紀錄，409 為衝突，422 為資料驗證失敗。

## API 功能測試

使用 db/README.md 的 PowerShell 指令載入 PG 環境變數，測試帳號需有建立 schema 權限。執行 `npm test` 或：

```powershell
& .local-db/node-v22.22.0-win-x64/node.exe --test tests/api.test.js
```

測試建立獨立 schema、套用六份遷移，透過實際 HTTP 連線與三個 Cookie 工作階段測試全部端點，結束後移除該 schema。涵蓋指派與撤回、停用人員、退回與重開、完成條件、異動紀錄、版本競爭、並行重送、三方 SSE 通知及登出。測試以注入的身分驗證函式提供帳號；實際 Google 帳號登入驗收需要部署環境的 Client ID 與授權帳號。

