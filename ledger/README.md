# 記帳系統

手機記帳網站：https://froststin.github.io/travel/ledger/

- 放在旅程手帖網站底下，比照投資日報：後端程式在旅程手帖的 Apps Script（`gas/Ledger.gs`），資料另外放；旅程手帖在 LINE 提供入口：圖文選單「記帳」分頁（和「旅遊」「投資」並列）、傳「記帳系統」，或點快速按鈕「💰 記帳系統」
- 登入共用旅程手帖的 LIFF（`2011768794-Lhly8AIw`），從 LINE 開啟 `https://liff.line.me/2011768794-Lhly8AIw/ledger/` 會自動登入
- 帳本存在旅程手帖同一個 Google 帳號的雲端硬碟，放在另開的「記帳資料」資料夾，每人一個子資料夾
- `config.js` 留空時是預覽模式：使用範例資料，只存在這個瀏覽器

## 結構

| 位置 | 內容 |
|---|---|
| `ledger/index.html` | 整個網站（介面與帳務計算） |
| `ledger/config.js` | LIFF ID 與後端網址（不是機密）；apiUrl 必須和 `js/config.js` 一樣（測試會檢查） |
| `ledger/manifest.webmanifest`、`icon-*.png` | 加到 iPhone 桌面用 |
| `gas/Ledger.gs` | 後端：`ledgerGet`、`ledgerSave`，掛在旅程手帖的 `Main.gs` 的 `apiAction_` 底下 |
| `gas/test/run.cjs` | 測試裡的「記帳系統（Ledger.gs）」段落 |

雲端硬碟裡的樣子：

```
記帳資料/
└─ {LINE 名稱}_{隨機碼}/
   ├─ ledger.json   網站讀寫的正本
   └─ 帳本          試算表（帳目、帳戶、預計收支），每次儲存後更新；可下載成 Excel，改了不會回寫
```

## 部署

和旅程手帖一起：`node gas/test/run.cjs` 全部通過 → commit、push 到 main。GitHub Actions 會部署後端，GitHub Pages 約 1 分鐘更新網站。

## 使用

1. 在 LINE 對旅程手帖官方帳號傳「記帳系統」，點「開啟記帳系統」。**第一位登入的人會自動成為使用者**
2. iPhone 桌面：用 Safari 開 https://froststin.github.io/travel/ledger/ →「分享」→「加入主畫面」→ 從桌面開啟，用 LINE 登入一次
3. 要讓其他人使用：對方登入後畫面會顯示一組代號，把它加到旅程手帖 Apps Script「專案設定 → 指令碼屬性」的 `LEDGER_USERS`（逗號分隔）

4. 銀行帳戶餘額不想算進總金額（例如代管的錢）：帳戶 → 點帳戶 →「編輯帳戶」→「餘額是否納入總金額」選「不納入」，帳戶會移到「銀行」下方的灰底「不納入總金額」區。只影響帳戶頁的淨資產，記帳、月報與預計收支照常計算
5. 修改分期的記帳內容：點分期 →「修改記帳內容」。第 1 期還沒結帳時全部可改；已有期數結帳時只能改分類、備註與照片
6. 消費分期記錯卡：點分期 →「更換信用卡」。只搬還沒結帳的期數並改用新卡的結帳日，已結帳的期數留在原卡；帳單分期不能換卡

## 指令碼屬性（旅程手帖的 Apps Script 專案）

| 名稱 | 說明 |
|---|---|
| `LEDGER_USERS` | 可使用記帳的 LINE userId，逗號分隔；留空時第一位使用者自動加入。和旅程手帖的 `ALLOWED_USERS` 分開 |
| `LEDGER_ROOT_FOLDER_ID` | 「記帳資料」資料夾，自動建立 |
| `ledger_u_…` | 每位使用者的資料夾與檔案位置，自動維護，不要手動改 |

登入憑證和旅程手帖共用：在記帳按「登出所有裝置」，旅程手帖也會一起登出。

## 限制（第一版）

- 尚未做 LINE 到期推播與每日排程；預計收支在開啟網頁時自動入帳
- 整本帳（含收據照片）一起存，照片多時儲存會變慢，上限約 20MB
- 沒有離線功能，沒網路時無法記帳
