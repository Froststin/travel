// 記帳系統設定（不是機密，可以公開）
// liffId：和旅程手帖共用同一個 LIFF（Endpoint 是 /travel/，記帳在它底下的 ledger/）
// apiUrl：記帳 Apps Script 網頁應用程式網址（和旅程手帖同一個 Google 帳號、不同專案）
// 兩個都留空時是預覽模式：使用範例資料，只存在這個瀏覽器
window.LEDGER_CONFIG = {
  liffId: '2011768794-Lhly8AIw',
  apiUrl: 'https://script.google.com/macros/s/AKfycbwzzeUgEFp0XTPfcQa3_DBaYaRPuOBPIiZVlyquT1SNlVvvifh_tiaIAzmRbLJavrNv/exec',
};
