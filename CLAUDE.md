# 旅程手帖

旅遊行程規劃網站（GitHub Pages）＋ LINE 官方帳號。功能與檔案說明見 `README.md`。

## 結構

- 前端：純 HTML／CSS／JS，不用建置工具；`index.html`、`css/`、`js/`（`config.js` 放後端網址）、`sw.js`（離線快取）、`version.json`
- 後端：`gas/` 為 Google Apps Script（`Main.gs` 進入點、`Store.gs` 試算表存取、`Bot.gs`／`Line.gs` LINE、`Invest.gs` 投資分析的 LINE 轉送）
- 資料存在 Google 試算表與 Drive，不另開資料庫
- `ledger/`：記帳系統網站（說明見 `ledger/README.md`），後端在 `gas/Ledger.gs`，比照投資日報：共用這個專案與登入、資料另放雲端硬碟「記帳資料」；LINE 入口是「記帳系統」。旅程的「記帳」指令是旅程分帳，兩者不同

## 開發規矩

- 每次更新網站，`version.json`、`js/config.js` 的 `version`、`ledger/index.html` 的 `VER` 一起加 1（三者要一致），已開著的網頁才會自動抓新檔案
- 試算表欄位變更要走 `Store.gs` 的 `ensureSchema_` 並提高 `SCHEMA_VERSION`，不可手動改舊資料
- 這是公開 repo：金鑰只放 Apps Script 指令碼屬性或 `~/Coding/KEY/`，不可寫進程式或 commit；`.clasp.json` 不進 git

## 驗證（完成標準）

- 後端：`node gas/test/run.cjs` 全部通過
- 前端：本機開 `index.html` 實際操作改到的畫面（手機寬度也要看）

## 部署（測試通過後直接做，不用再問）

- 前端：commit、push 後 GitHub Pages 約 1 分鐘更新
- 後端：合併進 main 且 `gas/` 有變動時，GitHub Actions（`.github/workflows/deploy-gas.yml`）會先跑後端測試，通過才自動 `clasp push -f` 並 `clasp deploy -i <部署 ID>` 更新同一個部署；部署結果看 Actions 頁面。前端與後端因此會一起上線
- 手動部署（Actions 失敗或還沒設定時）：`clasp push -f && clasp deploy -i <部署 ID> -d "說明"`，一定要帶 `-i` 更新同一個部署（部署 ID 見 `js/config.js` 的 apiUrl）
- 詳細設定（LINE、指令碼屬性、匯率）見 `~/Coding/claude/Output/MD/旅程手帖/travel-project.md`
