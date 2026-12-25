# RVLLebalReportPage

本分支同時保留 ChatGPT Sites 版和原本的內網 Docker 版。

## ChatGPT Sites

直接在 [sites/](sites/) 修改網站。頁面在 `sites/app/`，API 驗證與資料規則在 `sites/db/`，D1 結構變更在 `sites/drizzle/`。這些檔案由本專案直接追蹤。請勿在 `sites/` 內另建 Git 儲存庫。

使用 Node.js 22.13 以上版本，在專案根目錄執行下列指令。

```sh
cd sites
npm run install:ci
node db/service.test.js
npm run build
```

Git 提交和 Sites 發布是兩個步驟。發布時使用獨立的 Sites 部署工作區，先核對線上版本，再同步本分支已提交的 `sites/` 內容，包含刪除的檔案。不要同步外層的 Docker 設定、秘密或本機資料。詳見 [Sites 建置說明](sites/README.md) 和 [搬移與回復計畫](docs/Sites搬移計畫.md)。

## 內網 Docker 版

下方文件適用於原本的 `web/`、`api/` 和 PostgreSQL。

## 專案文件

正式工作空間由 API 服務的根路徑提供，登入後可從同一導覽切換工作看板、資料管理及人員管理。設定步驟見下方 API 文件。

- [API 啟動、介接與功能測試](api/README.md)
- [Docker 部署指南](docs/docker部署指南.md)

- [需求規格書](docs/需求規格書.md)：功能、資料欄位、操作流程、同步要求與驗收條件。
- [開發計畫書](docs/開發計畫書.md)：建議架構、開發階段、測試、部署與風險。

## Docker 部署

依 [Docker 部署指南](docs/docker部署指南.md) 準備 `.env`、資料庫密碼和 TLS 憑證後，在專案根目錄執行 `docker compose -f compose.yaml -f compose.lan.yaml up -d --build --wait`。Compose 會初始化資料庫、套用尚未執行的遷移，再啟動網站及有線網路的 HTTPS 入口。

## 正式前端

使用 React、TypeScript 與 Vite。執行 `npm ci` 安裝相依套件，再執行 `npm start` 建置並啟動服務。部署設定請見 [API 文件](api/README.md)。
