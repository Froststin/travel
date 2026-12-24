/* ============================================================
 * 記帳系統（ledger/ 網站）的後端：比照投資日報，共用這個專案與登入，資料另外放
 *
 *  - 網站 API：ledgerGet、ledgerSave（登入憑證和旅程手帖相同，見 Main.gs）
 *  - 誰能用：LEDGER_USERS（逗號分隔的 LINE userId）。留空時，第一位使用的人自動成為唯一使用者；
 *            和旅程手帖的 ALLOWED_USERS 分開，旅伴不會因此看得到記帳
 *  - 資料：雲端硬碟「記帳資料」資料夾，每人一個子資料夾（名稱不含 userId）
 *      記帳資料/{LINE 名稱}_{隨機碼}/
 *        ├─ ledger.json   網站讀寫的正本（整本帳）
 *        └─ 帳本          試算表，每次儲存後更新，方便查看或下載成 Excel；改了不會回寫
 *  - 防覆蓋：每次儲存版本加 1，網站送來的 baseRev 不是目前版本就回 409
 *
 * 指令碼屬性（自動維護）：LEDGER_USERS、LEDGER_ROOT_FOLDER_ID、ledger_u_<userId 雜湊>
 * ============================================================ */

/* ---------- LINE 入口：圖文選單「記帳」分頁（Invest.gs 的分頁選單）與文字指令（Bot.gs） ---------- */
// 上排 3 格、下排 4 格，順序要跟 tools/make_invest_menu.py 的 LEDGER 一致
function ledgerMenuActions_() {
  const open = (q) => ({ type: 'uri', uri: `${LEDGER_URL}${q}` });
  return [open(''), open('?tab=due'), open('?tab=plan'), open('?tab=acc'), open('?tab=rep'),
    { type: 'message', text: '記帳桌面' }, { type: 'message', text: '記帳說明' }];
}

const LEDGER_HELP = [
  '💰 記帳系統',
  '日常收支、信用卡繳款與分期、預計收支、月報（和旅程的帳分開）',
  '',
  '・點「開啟記帳系統」，在 LINE 裡會自動登入',
  '・下方選單切到「記帳」分頁，可以直接開待繳款、預計收支、帳戶、月報',
  '・加到 iPhone 桌面：傳「記帳桌面」看步驟',
  '・資料存在 Google 雲端硬碟，LINE 和桌面看到的是同一本帳',
].join('\n');

const LEDGER_DESKTOP_HELP = [
  '📲 把記帳加到 iPhone 桌面',
  '1. 點下方「用 Safari 開啟」',
  '2. 按 Safari 下方的「分享」→「加入主畫面」',
  '3. 從桌面開啟，用 LINE 登入一次（之後 30 天內不用再登入）',
  '',
  `網址：${SITE_URL}ledger/`,
].join('\n');

const LEDGER_ROOT_NAME = '記帳資料';
const LEDGER_MAX_CHARS = 20 * 1024 * 1024; // 一本帳（含收據照片）最大約 20MB

function ledgerAction_(userId, body) {
  ledgerAllowed_(userId);
  if (body.action === 'ledgerGet') return withLock_(() => ledgerLoad_(userId, body.name));
  const text = JSON.stringify(body.data === undefined ? null : body.data);
  ledgerCheck_(body.data, text);
  return withLock_(() => ledgerSave_(userId, text, Number(body.baseRev)));
}

function ledgerUsers_() {
  return prop_('LEDGER_USERS').split(',').map((s) => s.trim()).filter(Boolean);
}

function ledgerAllowed_(userId) {
  if (!ledgerUsers_().length) {
    withLock_(() => {
      if (!ledgerUsers_().length) PropertiesService.getScriptProperties().setProperty('LEDGER_USERS', userId);
    });
  }
  if (!ledgerUsers_().includes(userId)) {
    throw apiError_(403, `這個 LINE 帳號還沒開通記帳。請把這組代號交給管理員加入名單：${userId}`);
  }
}

function ledgerKey_(userId) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(userId));
  return `ledger_u_${Utilities.base64EncodeWebSafe(d).replace(/=+$/, '').slice(0, 22)}`;
}

function ledgerUser_(userId) {
  try {
    return JSON.parse(prop_(ledgerKey_(userId)) || 'null');
  } catch (err) {
    return null;
  }
}

function ledgerSetUser_(userId, rec) {
  PropertiesService.getScriptProperties().setProperty(ledgerKey_(userId), JSON.stringify(rec));
}

function ledgerRoot_() {
  const id = prop_('LEDGER_ROOT_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (err) { /* 資料夾被永久刪除：重新建立 */ }
  }
  const f = DriveApp.createFolder(LEDGER_ROOT_NAME);
  PropertiesService.getScriptProperties().setProperty('LEDGER_ROOT_FOLDER_ID', f.getId());
  return f;
}

function ledgerCode_() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Utilities.getUuid().replace(/-/g, '').slice(0, 6).split('').map((c) => chars[parseInt(c, 16) % chars.length]).join('');
}

function ledgerFolderName_(name) {
  const s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 30);
  return `${s || '使用者'}_${ledgerCode_()}`;
}

/** 第一次使用時建立資料夾與 ledger.json；中途失敗再呼叫一次會沿用已建立的部分 */
function ledgerEnsure_(userId, name) {
  const rec = ledgerUser_(userId) || {};
  if (rec.folderId) {
    try {
      const f = DriveApp.getFolderById(rec.folderId);
      if (f.isTrashed()) throw new Error('trashed');
    } catch (err) {
      rec.folderId = rec.fileId = rec.sheetId = '';
    }
  }
  if (!rec.folderId) {
    rec.folderId = ledgerRoot_().createFolder(ledgerFolderName_(name)).getId();
    rec.rev = 0;
    ledgerSetUser_(userId, rec);
  }
  if (!rec.fileId) {
    const blob = Utilities.newBlob('null', 'application/json', 'ledger.json');
    rec.fileId = DriveApp.getFolderById(rec.folderId).createFile(blob).getId();
    rec.rev = 0;
    ledgerSetUser_(userId, rec);
  }
  return rec;
}

function ledgerLoad_(userId, name) {
  const rec = ledgerEnsure_(userId, name);
  let data = null;
  try {
    data = JSON.parse(DriveApp.getFileById(rec.fileId).getBlob().getDataAsString('UTF-8') || 'null');
  } catch (err) {
    data = null;
  }
  return { data, rev: rec.rev || 0 };
}

/** 只檢查大致結構與大小，帳務計算在網頁上 */
function ledgerCheck_(data, text) {
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(data) || ['acc', 'tx', 'cat', 'plan', 'sch'].some((k) => !Array.isArray(data[k])) || !isObj(data.files) || !isObj(data.bud)) {
    throw apiError_(400, '帳本格式錯誤');
  }
  if (text.length > LEDGER_MAX_CHARS) throw apiError_(413, '帳本太大（多半是照片太多），請刪除部分收據照片後再試');
}

function ledgerSave_(userId, text, baseRev) {
  const rec = ledgerEnsure_(userId, '');
  const rev = rec.rev || 0;
  if (baseRev !== rev) throw apiError_(409, '帳本已在其他裝置更新');
  DriveApp.getFileById(rec.fileId).setContent(text);
  rec.rev = rev + 1;
  rec.savedAt = new Date().toISOString();
  ledgerSetUser_(userId, rec);
  try {
    ledgerSyncSheet_(userId, rec, JSON.parse(text));
  } catch (err) {
    console.error(`記帳試算表更新失敗：${err && err.message}`); // 正本已存好，下次儲存再補
  }
  return { rev: rec.rev };
}

/* ---------- 試算表（檢視用） ---------- */
const LEDGER_TABS = {
  帳目: ['日期', '類型', '金額', '幣別', '帳戶', '轉入帳戶', '轉入金額', '分類', '備註', '分期', '自動入帳'],
  帳戶: ['名稱', '類型', '幣別', '起始餘額', '起始日期', '末四碼', '信用額度', '結帳日', '繳款日', '使用中', '納入總金額'],
  預計收支: ['名稱', '類型', '金額', '帳戶', '分類', '第一次日期', '頻率', '結束日期', '使用中'],
};
const LEDGER_TYPE = { expense: '支出', income: '收入', transfer: '轉帳', adjust: '調整' };
const LEDGER_KIND = { bank: '銀行', credit: '信用卡', sec: '證券戶', fx: '外幣帳戶', cash: '現金', other: '其他' };
const LEDGER_FREQ = { once: '單次', w: '每週', 1: '每月', 2: '每兩個月', 3: '每三個月', 6: '每半年', 12: '每年' };

/** 文字一律以純文字寫入：開頭是 = + - @ 的內容不可被當成公式 */
function ledgerCell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  const s = String(v);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function ledgerRows_(data) {
  const accOf = (id) => data.acc.find((a) => a.id === id);
  const accName = (id) => (accOf(id) ? accOf(id).name : '');
  const catName = (id) => { const c = data.cat.find((x) => x.id === id); return c ? c.name : ''; };
  const planOf = (id) => data.plan.find((p) => p.id === id);
  const tx = data.tx.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((t) => {
    const a = accOf(t.acc) || accOf(t.to);
    const p = planOf(t.plan);
    return [t.date, LEDGER_TYPE[t.type] || t.type, Number(t.amt) || 0, a ? a.cur : '', accName(t.acc), accName(t.to),
      t.toAmt === undefined || t.toAmt === null ? '' : Number(t.toAmt), catName(t.cat), t.note || '',
      p && t.no ? `${t.no}/${p.n}` : '', t.sch ? '是' : ''];
  });
  const acc = data.acc.map((a) => [a.name, LEDGER_KIND[a.kind] || a.kind, a.cur, Number(a.open) || 0, a.openDate || '',
    a.last4 || '', a.kind === 'credit' ? Number(a.limit) || 0 : '', a.close || '', a.dueDay || '', a.on ? '是' : '否', a.noSum ? '否' : '是']);
  const sch = data.sch.map((x) => [x.name, LEDGER_TYPE[x.type] || x.type, Number(x.amt) || 0, accName(x.acc), catName(x.cat),
    x.start, LEDGER_FREQ[x.freq] || x.freq, x.end || '', x.on ? '是' : '否']);
  return { 帳目: tx, 帳戶: acc, 預計收支: sch };
}

function ledgerSyncSheet_(userId, rec, data) {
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
    ledgerSetUser_(userId, rec);
  }
  const rows = ledgerRows_(data);
  Object.keys(LEDGER_TABS).forEach((name) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    const head = LEDGER_TABS[name];
    const values = [head].concat(rows[name].map((r) => r.map(ledgerCell_)));
    sh.clearContents();
    sh.getRange(1, 1, values.length, head.length).setValues(values);
    sh.setFrozenRows(1);
  });
  ss.getSheets().filter((sh) => !LEDGER_TABS[sh.getName()]).forEach((sh) => ss.deleteSheet(sh));
}
