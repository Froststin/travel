/* 後端測試：node gas/test/run.cjs
 * 從 doPost 進去測，和網站實際呼叫的路徑相同 */
const assert = require('assert');
const { post, props, drive, sheets, flags } = require('./harness.cjs');

/* ---------- 測試 ---------- */
let passed = 0;
const failed = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  ✗ ${name}\n    ${err.message}`);
  }
}
const ledger = (extra = {}) => ({ acc: [], tx: [], cat: [{ id: 'food', name: '餐飲', type: 'expense' }], plan: [], sch: [], files: {}, bud: {}, ...extra });

console.log('登入');
test('沒有憑證回 401', () => {
  const r = post({ action: 'get' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 401);
});
test('LINE 驗證失敗回 401', () => {
  assert.strictEqual(post({ action: 'get', idToken: 'bad' }).status, 401);
});
test('格式錯誤的內容回 400', () => {
  assert.strictEqual(post('not json').status, 400);
});

let sessA;
console.log('第一次使用');
test('名單空白時，第一位登入的人自動成為使用者，並建立自己的資料夾', () => {
  const r = post({ action: 'get', idToken: 'good:UA', name: '小明' });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.data, null);
  assert.strictEqual(r.rev, 0);
  assert.ok(r.session && r.session.token);
  sessA = r.session.token;
  assert.strictEqual(props.ALLOWED_USERS, 'UA');
  const root = Object.entries(drive.folders).find(([, f]) => f.name === '記帳資料');
  const mine = Object.values(drive.folders).find((f) => f.parent === root[0]);
  assert.match(mine.name, /^小明_[A-Z2-9]{6}$/);
  assert.ok(!mine.name.includes('UA'), '資料夾名稱不可含 userId');
});
test('第二個人登入：回 403 並附上代號，不建立資料夾', () => {
  const before = Object.keys(drive.folders).length;
  const r = post({ action: 'get', idToken: 'good:UB', name: '小華' });
  assert.strictEqual(r.status, 403);
  assert.ok(r.error.includes('UB'));
  assert.strictEqual(Object.keys(drive.folders).length, before);
});
test('再次讀取沿用同一個資料夾，不會建立第二份', () => {
  const before = Object.keys(drive.folders).length;
  const r = post({ action: 'get', session: sessA });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(Object.keys(drive.folders).length, before);
});

console.log('儲存');
test('儲存後讀回內容一致，版本加 1，並更新試算表', () => {
  const data = ledger({ acc: [{ id: 'a1', name: '薪轉帳戶', kind: 'bank', cur: 'TWD', open: 1000, on: 1 }],
    tx: [{ id: 't1', type: 'expense', amt: 120, acc: 'a1', cat: 'food', date: '2027-01-08', note: '=1+1 <b>x</b> 🍱' }] });
  const s = post({ action: 'save', session: sessA, baseRev: 0, data });
  assert.strictEqual(s.ok, true, s.error);
  assert.strictEqual(s.rev, 1);
  const g = post({ action: 'get', session: sessA });
  assert.deepStrictEqual(g.data, data);
  assert.strictEqual(g.rev, 1);
  const ss = Object.values(sheets)[0];
  assert.deepStrictEqual(Object.keys(ss.tabs).sort(), ['帳戶', '帳目', '預計收支'].sort(), '預設空白工作表要刪掉');
  assert.strictEqual(ss.tabs['帳目'][1][0], '2027-01-08');
  assert.strictEqual(ss.tabs['帳目'][1][2], 120);
  assert.strictEqual(ss.tabs['帳目'][1][8], "'=1+1 <b>x</b> 🍱", '備註開頭是 = 時不可被當成公式');
  assert.strictEqual(ss.tabs['帳目'][1][4], '薪轉帳戶');
});
test('版本不符（其他裝置已更新）回 409，不覆蓋', () => {
  const r = post({ action: 'save', session: sessA, baseRev: 0, data: ledger() });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(post({ action: 'get', session: sessA }).data.tx.length, 1);
});
test('格式錯誤的帳本回 400', () => {
  assert.strictEqual(post({ action: 'save', session: sessA, baseRev: 1, data: { acc: 'x' } }).status, 400);
  assert.strictEqual(post({ action: 'save', session: sessA, baseRev: 1, data: null }).status, 400);
  assert.strictEqual(post({ action: 'save', session: sessA, baseRev: 1, data: [] }).status, 400);
});
test('帳本太大回 413', () => {
  const big = ledger({ files: { x: 'a'.repeat(21 * 1024 * 1024) } });
  assert.strictEqual(post({ action: 'save', session: sessA, baseRev: 1, data: big }).status, 413);
});
test('試算表更新失敗時，正本仍然存好', () => {
  const id = Object.keys(sheets)[0];
  const keep = sheets[id];
  delete sheets[id];
  flags.failSheet = true;
  const r = post({ action: 'save', session: sessA, baseRev: 1, data: ledger() });
  flags.failSheet = false;
  sheets[id] = keep;
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.rev, 2);
});
test('忙碌時回 503，保留原資料', () => {
  flags.lockBusy = true;
  const r = post({ action: 'save', session: sessA, baseRev: 2, data: ledger({ tx: [] }) });
  flags.lockBusy = false;
  assert.strictEqual(r.status, 503);
});

console.log('資料隔離');
let sessB;
test('加入名單後，第二個人有自己的資料夾，看不到別人的帳', () => {
  props.ALLOWED_USERS = 'UA,UB';
  const r = post({ action: 'get', idToken: 'good:UB', name: '小華' });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.data, null);
  sessB = r.session.token;
  const s = post({ action: 'save', session: sessB, baseRev: 0, data: ledger({ tx: [{ id: 'b1' }] }) });
  assert.strictEqual(s.rev, 1);
  assert.strictEqual(post({ action: 'get', session: sessA }).rev, 2, 'A 的版本不受 B 影響');
  assert.strictEqual(post({ action: 'get', session: sessB }).data.tx[0].id, 'b1');
});
test('前端傳來的 userId 一律忽略', () => {
  const r = post({ action: 'get', session: sessB, userId: 'UA', u: 'UA' });
  assert.strictEqual(r.data.tx[0].id, 'b1');
});
test('竄改憑證內容回 401', () => {
  const [body, sig] = sessB.split('.');
  const p = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  p.u = 'UA';
  const fake = Buffer.from(JSON.stringify(p)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.strictEqual(post({ action: 'get', session: `${fake}.${sig}` }).status, 401);
});
test('從名單移除後立即無法使用', () => {
  props.ALLOWED_USERS = 'UA';
  assert.strictEqual(post({ action: 'get', session: sessB }).status, 403);
  props.ALLOWED_USERS = 'UA,UB';
});

console.log('登出');
test('登出所有裝置後，舊憑證失效；重新用 LINE 登入可以再用', () => {
  const r = post({ action: 'logoutAll', session: sessA });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(post({ action: 'get', session: sessA }).status, 401);
  const again = post({ action: 'get', idToken: 'good:UA' });
  assert.strictEqual(again.ok, true);
  assert.strictEqual(again.rev, 2);
});
test('未知的動作回 400', () => {
  assert.strictEqual(post({ action: 'drop', session: sessB }).status, 400);
});

console.log(`\n${passed} 通過，${failed.length} 失敗`);
if (failed.length) process.exit(1);
