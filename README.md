# RVLLebalReportPage

區域網路標註工作管理網站，供三位管理員共同管理資料批次、標註人員及工作進度。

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
