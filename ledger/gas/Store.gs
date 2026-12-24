/* ============================================================
 * 資料存放：每位使用者一個資料夾
 *   記帳資料/
 *   └─ {LINE 名稱}_{隨機碼}/
 *      ├─ ledger.json   整本帳（網站讀寫的正本）
 *      └─ 帳本          Google 試算表，每次儲存後更新，方便查看或匯出 Excel（只供檢視，改了不會回寫）
 * 使用者對應的位置記在指令碼屬性 u_<userId 雜湊>，資料夾名稱不含 userId。
 * ============================================================ */

/** 第一次部署後，在 Apps Script 編輯器手動執行一次：完成授權並建立「記帳資料」資料夾 */
function setup() {
  const root = rootFolder_();
  console.log(`記帳資料夾：${root.getUrl()}`);
  UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', { method: 'post', payload: { id_token: 'x', client_id: LOGIN_CHANNEL_ID }, muteHttpExceptions: true });
  SpreadsheetApp.getActiveSpreadsheet(); // 讓授權畫面一併要求試算表權限
  console.log('授權完成');
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    throw apiError_(503, '系統忙碌中，請稍後再試');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function userKey_(userId) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(userId));
  return `u_${Utilities.base64EncodeWebSafe(d).replace(/=+$/, '').slice(0, 22)}`;
}

function readUser_(userId) {
  try {
    return JSON.parse(prop_(userKey_(userId)) || 'null');
  } catch (err) {
    return null;
  }
}

function writeUser_(userId, rec) {
  setProp_(userKey_(userId), JSON.stringify(rec));
}

function sessionsFrom_(userId) {
  const rec = readUser_(userId);
  return (rec && rec.from) || 0;
}

/** 登出所有裝置：這個時間以前發出的憑證全部失效 */
function revokeSessions_(userId) {
  const rec = readUser_(userId) || {};
  rec.from = Date.now();
  writeUser_(userId, rec);
}

function rootFolder_() {
  const id = prop_('ROOT_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (err) { /* 資料夾被刪掉了，重新建立 */ }
  }
  const f = DriveApp.createFolder(ROOT_FOLDER_NAME);
  setProp_('ROOT_FOLDER_ID', f.getId());
  return f;
}

function randomCode_() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Utilities.getUuid().replace(/-/g, '').slice(0, 6).split('')
    .map((c) => chars[parseInt(c, 16) % chars.length]).join('');
}

function safeName_(name) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 30);
  return s || '使用者';
}

/** 第一次使用時建立資料夾與 ledger.json；中途失敗再呼叫一次會沿用已建立的部分 */
function ensureUser_(userId, name) {
  const rec = readUser_(userId) || {};
  if (rec.folderId) {
    try {
      DriveApp.getFolderById(rec.folderId);
    } catch (err) {
      rec.folderId = rec.fileId = rec.sheetId = ''; // 資料夾被永久刪除：重新建立
    }
  }
  if (!rec.folderId) {
    rec.folderId = rootFolder_().createFolder(`${safeName_(name)}_${randomCode_()}`).getId();
    rec.rev = 0;
    writeUser_(userId, rec);
  }
  if (!rec.fileId) {
    const folder = DriveApp.getFolderById(rec.folderId);
    rec.fileId = folder.createFile('ledger.json', 'null', 'application/json').getId();
    rec.rev = 0;
    writeUser_(userId, rec);
  }
  return rec;
}

function loadLedger_(userId, name) {
  const rec = ensureUser_(userId, name);
  const text = DriveApp.getFileById(rec.fileId).getBlob().getDataAsString('UTF-8');
  let data = null;
  try {
    data = JSON.parse(text || 'null');
  } catch (err) {
    data = null;
  }
  return { data, rev: rec.rev || 0 };
}

/** 帳本格式檢查：只確認大致結構與大小，計算規則在網頁上 */
function checkLedger_(data, text) {
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(data)) throw apiError_(400, '帳本格式錯誤');
  for (const k of ['acc', 'tx', 'cat', 'plan', 'sch']) {
    if (!Array.isArray(data[k])) throw apiError_(400, '帳本格式錯誤');
  }
  if (!isObj(data.files) || !isObj(data.bud)) throw apiError_(400, '帳本格式錯誤');
  if (text.length > MAX_DATA_CHARS) throw apiError_(413, '帳本太大（多半是照片太多），請刪除部分收據照片後再試');
}

/** baseRev 和目前版本不同代表其他裝置已經存過，拒絕覆蓋 */
function saveLedger_(userId, text, baseRev) {
  const rec = ensureUser_(userId, '');
  const rev = rec.rev || 0;
  if (baseRev !== rev) throw apiError_(409, '帳本已在其他裝置更新');
  DriveApp.getFileById(rec.fileId).setContent(text);
  rec.rev = rev + 1;
  rec.savedAt = nowStr_();
  writeUser_(userId, rec);
  try {
    syncSheet_(userId, rec, JSON.parse(text));
  } catch (err) {
    console.error(`試算表更新失敗：${err && err.message}`); // 正本已存好，試算表下次儲存再補
  }
  return { rev: rec.rev };
}

/* ---------- 試算表（檢視用） ---------- */
const SHEET_TABS = {
  帳目: ['日期', '類型', '金額', '幣別', '帳戶', '轉入帳戶', '轉入金額', '分類', '備註', '分期', '自動入帳'],
  帳戶: ['名稱', '類型', '幣別', '起始餘額', '起始日期', '末四碼', '信用額度', '結帳日', '繳款日', '使用中'],
  預計收支: ['名稱', '類型', '金額', '帳戶', '分類', '第一次日期', '頻率', '結束日期', '使用中'],
};
const TYPE_NAMES = { expense: '支出', income: '收入', transfer: '轉帳', adjust: '調整' };
const KIND_NAMES = { bank: '銀行', credit: '信用卡', sec: '證券戶', fx: '外幣帳戶', cash: '現金', other: '其他' };
const FREQ_NAMES = { once: '單次', w: '每週', 1: '每月', 2: '每兩個月', 3: '每三個月', 6: '每半年', 12: '每年' };

/** 文字一律以純文字寫入：開頭是 = + - @ 的內容不可被當成公式 */
function cell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  const s = String(v);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function sheetRows_(data) {
  const accOf = (id) => data.acc.find((a) => a.id === id);
  const accName = (id) => (accOf(id) ? accOf(id).name : '');
  const catName = (id) => { const c = data.cat.find((x) => x.id === id); return c ? c.name : ''; };
  const planOf = (id) => data.plan.find((p) => p.id === id);
  const tx = data.tx.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((t) => {
    const a = accOf(t.acc) || accOf(t.to);
    const p = planOf(t.plan);
    return [t.date, TYPE_NAMES[t.type] || t.type, Number(t.amt) || 0, a ? a.cur : '', accName(t.acc),
      accName(t.to), t.toAmt === undefined || t.toAmt === null ? '' : Number(t.toAmt), catName(t.cat), t.note || '',
      p && t.no ? `${t.no}/${p.n}` : '', t.sch ? '是' : ''];
  });
  const acc = data.acc.map((a) => [a.name, KIND_NAMES[a.kind] || a.kind, a.cur, Number(a.open) || 0, a.openDate || '',
    a.last4 || '', a.kind === 'credit' ? Number(a.limit) || 0 : '', a.close || '', a.dueDay || '', a.on ? '是' : '否']);
  const sch = data.sch.map((x) => [x.name, TYPE_NAMES[x.type] || x.type, Number(x.amt) || 0, accName(x.acc), catName(x.cat),
    x.start, FREQ_NAMES[x.freq] || x.freq, x.end || '', x.on ? '是' : '否']);
  return { 帳目: tx, 帳戶: acc, 預計收支: sch };
}

function syncSheet_(userId, rec, data) {
  let ss = null;
  if (rec.sheetId) {
    try {
      ss = SpreadsheetApp.openById(rec.sheetId);
    } catch (err) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('帳本');
    DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(rec.folderId));
    rec.sheetId = ss.getId();
    writeUser_(userId, rec);
  }
  const rows = sheetRows_(data);
  Object.keys(SHEET_TABS).forEach((name) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    const head = SHEET_TABS[name];
    const values = [head].concat(rows[name].map((r) => r.map(cell_)));
    sh.clearContents();
    sh.getRange(1, 1, values.length, head.length).setValues(values);
    sh.setFrozenRows(1);
  });
  // 新試算表預設的空白工作表用不到，刪掉
  ss.getSheets().filter((sh) => !SHEET_TABS[sh.getName()]).forEach((sh) => ss.deleteSheet(sh));
  return ss;
}
