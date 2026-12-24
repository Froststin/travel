// 記帳系統設定（不是機密，可以公開）
// liffId：和旅程手帖共用同一個 LIFF（Endpoint 是 /travel/，記帳在它底下的 ledger/）
// apiUrl：和旅程手帖共用同一個後端（記帳的程式在 gas/Ledger.gs），要和 js/config.js 的 apiUrl 一樣
// 兩個都留空時是預覽模式：使用範例資料，只存在這個瀏覽器
window.LEDGER_CONFIG = {
  liffId: '2011768794-Lhly8AIw',
  apiUrl: 'https://script.google.com/macros/s/AKfycbxjPX_V7LYnM6oRp3C4uu5dVMNKoCMWKTpymuqgl_SCj04MS8_RU78dPHnpBphLUWd3/exec',
};