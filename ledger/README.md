# 記帳系統

手機記帳網站：https://froststin.github.io/travel/ledger/

- 放在旅程手帖網站底下，但前後端都獨立：旅程手帖只提供 LINE 入口（傳「記帳系統」或點快速按鈕「💰 記帳系統」），比照投資日報的做法
- 登入共用旅程手帖的 LIFF（`2011768794-Lhly8AIw`），從 LINE 開啟 `https://liff.line.me/2011768794-Lhly8AIw/ledger/` 會自動登入
- 帳本存在旅程手帖同一個 Google 帳號的雲端硬碟，放在另開的「記帳資料」資料夾，每人一個子資料夾
- `config.js` 留空時是預覽模式：使用範例資料，只存在這個瀏覽器

## 結構

| 位置 | 內容 |
|---|---|
| `index.html` | 整個網站（介面與帳務計算） |
| `config.js` | LIFF ID 與後端網址（不是機密） |
| `manifest.webmanifest`、`icon-*.png` | 加到 iPhone 桌面用 |
| `gas/` | 記帳專用的 Apps Script 專案：`Main.gs` 進入點與登入、`Store.gs` 雲端硬碟存取、`Config.gs` 設定 |
| `gas/test/` | 後端測試：在 `ledger/` 底下執行 `node gas/test/run.cjs` |

`ledger/gas/` 和旅程手帖的 `gas/` 是兩個不同的 Apps Script 專案，旅程手帖的自動部署（`.github/workflows/deploy-gas.yml`）不會動到這裡。

雲端硬碟裡的樣子：

```
記帳資料/
└─ {LINE 名稱}_{隨機碼}/
   ├─ ledger.json   網站讀寫的正本
   └─ 帳本          試算表（帳目、帳戶、預計收支），每次儲存後更新；可下載成 Excel，改了不會回寫
```

## 部署

在 `ledger/` 底下執行（`.clasp.json` 不進 git，內容是 `{"scriptId":"1ZRDoSKSrVOpaz9Ltq9uom0kXNBSHS1tm62jxY12geJ_ZRKTjpyEjsUeR","rootDir":"gas"}`）：

```
node gas/test/run.cjs
clasp push -f
clasp deploy -i AKfycbwzzeUgEFp0XTPfcQa3_DBaYaRPuOBPIiZVlyquT1SNlVvvifh_tiaIAzmRbLJavrNv -d "說明"
```

一定要帶 `-i` 更新同一個部署，**不要另建新部署**，網址會改變。前端 commit、push 後 GitHub Pages 約 1 分鐘更新。

第一次部署後要授權一次：Apps Script 編輯器 → 選 `setup` → 執行 → 允許（雲端硬碟、試算表、外部連線）。

## 使用

1. 在 LINE 對旅程手帖官方帳號傳「記帳系統」，點「開啟記帳系統」。**第一位登入的人會自動成為使用者**
2. iPhone 桌面：用 Safari 開 https://froststin.github.io/travel/ledger/ →「分享」→「加入主畫面」→ 從桌面開啟，用 LINE 登入一次
3. 要讓其他人使用：對方登入後畫面會顯示一組代號，把它加到記帳 Apps Script「專案設定 → 指令碼屬性」的 `ALLOWED_USERS`（逗號分隔）

## 指令碼屬性（記帳的 Apps Script 專案）

| 名稱 | 說明 |
|---|---|
| `ALLOWED_USERS` | 可使用的 LINE userId，逗號分隔；留空時第一位登入者自動加入 |
| `ROOT_FOLDER_ID` | 「記帳資料」資料夾，自動建立 |
| `SESSION_SECRET` | 登入憑證簽章金鑰，自動產生；刪除會讓所有裝置重新登入 |
| `u_…` | 每位使用者的資料夾與檔案位置，自動維護，不要手動改 |

## 限制（第一版）

- 尚未做 LINE 到期推播與每日排程；預計收支在開啟網頁時自動入帳
- 整本帳（含收據照片）一起存，照片多時儲存會變慢，上限約 20MB
- 沒有離線功能，沒網路時無法記帳
