/* 本機測試：用假的 Google／LINE 服務載入所有 .gs，模擬 LINE 訊息與網站 API
 * 執行：node gas/test/run.cjs
 */
const H = require('./harness.cjs');
const { ctx, run, props, sent, flags, writes, sheets, cache, files, lockLog } = H;

// 走和正式環境一樣的入口（doPost → ensureSchema_ → handleWebhook_）
function hook() {
  ctx.__req = { parameter: { src: 'line', key: 'k' }, postData: { contents: JSON.stringify(ctx.__ev) } };
  run('doPost(__req)');
}

function rows(name) { run('__clearCache()'); ctx.__n = name; return run('readTable_(__n)'); }

/* ---------- 工具 ---------- */
let failures = 0;
function check(name, cond, detail) {
  if (!cond) failures++;
  console.log(`${cond ? '✔' : '✘'} ${name}${!cond && detail ? `\n    ${detail}` : ''}`);
}

function say(text, user = 'U1') {
  sent.length = 0;
  run('__clearCache()');
  ctx.__ev = { events: [{ type: 'message', replyToken: 'r', source: { userId: user }, message: { type: 'text', text } }] };
  hook();
  return lastReply();
}

function postback(data, user = 'U1') {
  sent.length = 0;
  run('__clearCache()');
  ctx.__ev = { events: [{ type: 'postback', replyToken: 'r', source: { userId: user }, postback: { data: JSON.stringify(data) } }] };
  hook();
  return lastReply();
}

function lastReply() {
  const r = sent.filter((s) => s.url.includes('message/reply')).pop();
  if (!r) return { text: '', msgs: [] };
  const msgs = r.body.messages;
  const text = msgs.map((m) => (m.type === 'text' ? m.text : `[flex] ${m.altText} ${JSON.stringify(m.contents)}`)).join('\n');
  return { text, msgs, quick: (msgs[msgs.length - 1].quickReply || { items: [] }).items };
}

function api(action, payload, token = 'good:U1') {
  run('__clearCache()');
  ctx.__req = { parameter: {}, postData: { contents: JSON.stringify({ action, idToken: token, ...payload }) } };
  return JSON.parse(run('doPost(__req)').s);
}

/* ---------- 圖文選單：版本不同時自動重建 ---------- */
const menuCreates = () => sent.filter((s) => s.url.endsWith('/v2/bot/richmenu'));
flags.menuImageMissing = true;
api('list', {});
check('圖文選單：圖片還抓不到時不建立、也不影響使用', menuCreates().length === 0 && !props.RICHMENU_VERSION && api('list', {}).ok);
flags.menuImageMissing = false;
api('list', {});
check('圖文選單：失敗後 10 分鐘內不重試', menuCreates().length === 0);
props.RICHMENU_TRIED_AT = String(Date.now() - 11 * 60 * 1000);
api('list', {});
const menu = menuCreates()[0] && menuCreates()[0].body;
check('圖文選單：自動重建成 7 格，含「匯出」', menuCreates().length === 1 && menu.areas.length === 7 && props.RICHMENU_VERSION === '2'
  && menu.areas.some((a) => a.action.text === '匯出' && a.bounds.x === 1250 && a.bounds.y === 843 && a.bounds.width === 625)
  && menu.areas.reduce((s, a) => s + a.bounds.width * a.bounds.height, 0) === 2500 * 1686, JSON.stringify(menu));
check('圖文選單：有上傳圖片並設為預設', sent.some((s) => /richmenu\/menu-\d+\/content$/.test(s.url)) && sent.some((s) => /user\/all\/richmenu\/menu-\d+$/.test(s.url)));
api('list', {});
check('圖文選單：已是最新版就不再重建', menuCreates().length === 1);
sent.length = 0;

/* ---------- 解析 ---------- */
const P = (code) => run(code);
const c0 = { today: '2026-10-29', trips: [], trip: { startDate: '2026-10-28', endDate: '2026-10-30' } };
ctx.__c0 = c0;
check('明天', P('extractDate_("明天吃什麼", __c0).date') === '2026-10-30');
check('大後天', P('extractDate_("大後天", __c0).date') === '2026-11-01');
check('第三天', P('extractDate_("第三天", __c0).date') === '2026-10-30');
check('Day 2', P('extractDate_("day 2 行程", __c0).date') === '2026-10-29');
check('10/28', P('extractDate_("10/28", __c0).date') === '2026-10-28');
check('1/5 跨年', P('extractDate_("1/5", __c0).date') === '2027-01-05');
check('11月3日', P('extractDate_("11月3日", __c0).date') === '2026-11-03');
check('星期五（旅程內）', P('extractDate_("星期五", __c0).date') === '2026-10-30');
check('下午三點半', P('extractTime_("下午三點半 喝咖啡").time') === '15:30');
check('10:05', P('extractTime_("10:05 清水寺").time') === '10:05');
check('$400', P('extractCost_("清水寺 $400").cost') === 400);
check('500元', P('extractCost_("拉麵 500元").cost') === 500);
check('花費幣別', P('extractCost_("清水寺 400円").currency') === 'JPY' && P('extractCost_("清水寺 ¥400").currency') === 'JPY'
  && P('extractCost_("拉麵 NT$300").currency') === 'TWD' && P('extractCost_("清水寺 $400").currency') === '' && P('extractCost_("拉麵 500元").currency') === '');
check('關鍵字：清水寺幾點', P('keywordOf_("清水寺幾點？")') === '清水寺');
check('類別：吃什麼', P('queryCategory_("吃什麼").category') === 'food');
check('猜類別：拉麵', P('guessCategory_("一蘭拉麵")') === 'food');
check('新旅程 10/28-10/30', P('JSON.stringify(parseTripSpec_("京都 10/28-10/30", __c0))') === JSON.stringify({ name: '京都', startDate: '2026-10-28', endDate: '2026-10-30' }));
check('新旅程 12/30-1/2 跨年', P('parseTripSpec_("東京 12/30-1/2", __c0).endDate') === '2027-01-02');
check('新旅程 12/1 5天', P('parseTripSpec_("沖繩 12/1 5天", __c0).endDate') === '2026-12-05');
check('新旅程 10/28-30', P('parseTripSpec_("大阪 10/28-30", __c0).endDate') === '2026-10-30');

/* ---------- 機器人對話 ---------- */
let r = say('今天');
check('沒有旅程時提示建立', r.text.includes('新旅程'), r.text);

r = say('新旅程 京都 10/28-10/30');
check('建立旅程', r.text.includes('已建立「京都」'), r.text);

r = say('新增 今天 10:00 清水寺 @清水寺 $400');
check('新增行程', r.text.includes('10:00 🏞️ 清水寺（清水寺）'), r.text);
say('新增 明天 12:30 一蘭拉麵 @祇園 980元');
say('新增 明天 9:00 伏見稻荷大社');
say('新增 第1天 16:00 飯店 Check-in');

r = say('今天');
check('今天 → Flex 行程卡片', r.msgs[0].type === 'flex' && r.text.includes('清水寺'), r.text.slice(0, 200));

r = say('明天吃什麼');
check('明天吃什麼 → 只列餐飲', r.text.includes('一蘭拉麵') && !r.text.includes('伏見'), r.text.slice(0, 300));

r = say('清水寺幾點');
check('清水寺幾點 → 單筆詳細', r.text.includes('Day 2') && r.text.includes('10:00'), r.text);

r = say('稻荷');
check('模糊：稻荷 → 伏見稻荷大社', r.text.includes('伏見稻荷大社'), r.text);

r = say('改 清水寺 11:30');
check('修改時間', r.text.includes('11:30 🏞️ 清水寺'), r.text);

r = say('改 伏見稻荷 到 第三天');
check('移到別天', r.text.includes('10/30'), r.text);

r = say('預算');
check('預算（台幣）', r.text.includes('預估花費：NT$1,380'), r.text);

r = say('刪除 拉麵');
check('刪除先確認', r.text.includes('確定要刪除') && r.quick[0].action.type === 'postback', r.text);
r = postback(JSON.parse(r.quick[0].action.data));
check('確認後刪除', r.text.includes('已刪除'), r.text);

r = say('日誌 抹茶超好喝');
check('寫日誌（現在叫備忘）', r.text.includes('已記到 10/29（四） 的備忘'), r.text);
r = say('日誌 今天好累');
check('日誌內容含「今天」仍當作新增', r.text.includes('已記到'), r.text);

sent.length = 0;
run('__clearCache()');
ctx.__ev = { events: [
  { type: 'message', replyToken: 'r1', source: { userId: 'U1' }, message: { type: 'image', id: 'm1', imageSet: { id: 's', index: 1, total: 2 } } },
  { type: 'message', replyToken: 'r2', source: { userId: 'U1' }, message: { type: 'image', id: 'm2', imageSet: { id: 's', index: 2, total: 2 } } },
] };
hook();
const imgReplies = sent.filter((s) => s.url.includes('message/reply'));
check('多張照片只回覆一次', imgReplies.length === 1 && imgReplies[0].body.messages[0].text.includes('2 張照片'), JSON.stringify(imgReplies));

r = say('旅遊日誌確認');
check('查看日誌', r.text.includes('抹茶超好喝') && r.text.includes('📷 照片'), r.text);

r = say('網站');
check('網站連結', r.text.includes('https://liff.line.me/2011768794-Lhly8AIw'), r.text);

r = say('所有旅程');
check('旅程列表', r.msgs[0].type === 'flex', r.text.slice(0, 200));

r = say('京都');
check('旅程名稱 → 整趟行程', r.msgs[0].type === 'flex' && r.text.includes('carousel'), r.text.slice(0, 200));

r = say('asdfgh');
check('找不到時友善提示', r.text.includes('找不到'), r.text);

r = say('今天', 'U2');
check('其他使用者看不到 U1 的資料', r.text.includes('還沒有任何旅程'), r.text);

flags.failFlex = true;
r = say('今天');
check('Flex 失敗時改回純文字', r.msgs[0].type === 'text' && r.text.includes('清水寺'), r.text);
flags.failFlex = false;

/* ---------- Google 地圖 ---------- */
r = say('新增 今天 13:00 八坂神社 @八坂神社 https://maps.app.goo.gl/abc123');
check('新增時貼地圖連結', rows('Activities').some((a) => a.title === '八坂神社' && a.mapUrl === 'https://maps.app.goo.gl/abc123'), r.text);
r = say('八坂神社');
check('查詢顯示地圖與導航連結', r.text.includes('🗺️ 地圖：https://maps.app.goo.gl/abc123') && r.text.includes('🧭 導航：https://www.google.com/maps/dir/?api=1&destination=%E5%85%AB%E5%9D%82%E7%A5%9E%E7%A4%BE'), r.text);
check('查詢的快速回覆有「開始導航」', r.quick[0].action.type === 'uri' && r.quick[0].action.uri.includes('/maps/dir/'), JSON.stringify(r.quick[0]));
r = say('導航 清水寺');
check('導航 清水寺', r.text.includes('destination=%E6%B8%85%E6%B0%B4%E5%AF%BA'), r.text);
r = say('清水寺怎麼去');
check('清水寺怎麼去', r.text.includes('/maps/dir/'), r.text);
r = say('導航 金閣寺');
check('行程外的地點也能導航', r.text.includes('金閣寺') && r.text.includes('destination=%E9%87%91%E9%96%A3%E5%AF%BA'), r.text);
r = say('今天路線');
check('今天路線串起多個地點', r.text.includes('waypoints=') && r.text.includes('1. 11:30 清水寺'), r.text);
r = say('今天');
check('Flex 有導航與當天路線按鈕', r.text.includes('🧭 導航') && r.text.includes('當天路線'), r.text.slice(0, 200));
r = say('改 八坂神社 https://maps.app.goo.gl/xyz');
check('修改地圖連結', rows('Activities').some((a) => a.title === '八坂神社' && a.mapUrl === 'https://maps.app.goo.gl/xyz'), r.text);
check('拒絕非 https 連結', P('cleanUrl_("javascript:alert(1)")') === '' && P('cleanUrl_("http://x.com")') === '');

/* ---------- 時間區間與移動時間 ---------- */
check('區間 09:00-12:00', P('JSON.stringify(extractTimeRange_("09:00-12:00 清水寺"))') === JSON.stringify({ time: '09:00', endTime: '12:00', rest: '清水寺' }));
check('區間 9點到12點半', P('extractTimeRange_("9點到12點半").endTime') === '12:30');
check('區間 下午2點~5點', P('JSON.stringify([extractTimeRange_("下午2點~5點").time, extractTimeRange_("下午2點~5點").endTime])') === '["14:00","17:00"]');
check('單一時間仍可用', P('JSON.stringify(extractTimeRange_("10:00 午餐"))') === JSON.stringify({ time: '10:00', endTime: '', rest: '午餐' }));
check('日期區間不會被當成時間', P('extractTimeRange_("10/28-10/30")') === null);
check('移動15分', P('extractTravel_("清水寺 移動15分").travelMin') === 15);
check('車程 1 小時 20 分', P('extractTravel_("車程 1 小時 20 分").travelMin') === 80);
check('步行約 20 分鐘', P('extractTravel_("步行約 20 分鐘").travelMin') === 20);
check('時間衝突判斷', P('scheduleIssue_({time:"09:00",endTime:"12:00"},{time:"12:00",travelMin:15})') === '預計 12:15 才會到，晚了 15 分鐘'
  && P('scheduleIssue_({time:"09:00",endTime:"12:00"},{time:"12:15",travelMin:15})') === '');

r = say('新增 明天 13:00-15:00 嵐山散步 @嵐山');
check('新增時間區間', r.text.includes('13:00–15:00 🏞️ 嵐山散步'), r.text);
r = say('新增 明天 15:00-16:00 嵐山午茶 移動15分');
check('新增移動時間並警告趕不上', r.text.includes('移動 15 分鐘') && r.text.includes('⚠️ 預計 15:15 才會到'), r.text);
r = say('改 嵐山午茶 15:15');
check('只改開始時間，結束時間跟著平移', r.text.includes('15:15–16:15') && !r.text.includes('⚠️'), r.text);
r = say('改 嵐山午茶 移動30分');
check('修改移動時間後再次警告', r.text.includes('移動 30 分鐘') && r.text.includes('晚了 15 分鐘'), r.text);
r = say('明天');
check('行程卡片顯示區間、移動與警告', r.text.includes('~15:00') && r.text.includes('移動 30 分鐘') && r.text.includes('⚠️'), r.text.slice(0, 400));
check('試算表存了結束與移動時間', rows('Activities').some((a) => a.title === '嵐山午茶' && a.endTime === '16:15' && a.travelMin === '30'));

/* ---------- 移動方式與車資 ---------- */
const T = (code) => JSON.parse(P(`JSON.stringify(${code})`));
let tv = T('extractTravel_("伏見稻荷 電車15分 車資230")');
check('電車15分 車資230', tv.travelMode === 'train' && tv.travelMin === 15 && tv.travelCost === 230 && tv.rest === '伏見稻荷', JSON.stringify(tv));
tv = T('extractTravel_("搭公車 20 分鐘")');
check('搭公車 20 分鐘', tv.travelMode === 'bus' && tv.travelMin === 20, JSON.stringify(tv));
tv = T('extractTravel_("移動 計程車 1小時 交通費 $3000")');
check('移動 計程車 1小時 交通費 $3000', tv.travelMode === 'taxi' && tv.travelMin === 60 && tv.travelCost === 3000, JSON.stringify(tv));
tv = T('extractTravel_("移動15分")');
check('移動15分（未指定方式）', tv.travelMode === '' && tv.travelMin === 15 && tv.travelCost === null, JSON.stringify(tv));
tv = T('extractTravel_("午餐 $500")');
check('行程花費不會被當成車資', tv === null, JSON.stringify(tv));
tv = T('extractTravel_("船岡山公園")');
check('地名含「船」不會被誤判', tv === null, JSON.stringify(tv));
check('導航帶入交通方式', P('navUrl_({location:"清水寺",travelMode:"train"})').endsWith('&travelmode=transit'));

r = say('新增 明天 19:30 先斗町晚餐 電車15分 車資230 $3000');
check('新增含移動方式與車資（沒寫單位當日幣，台幣為主）', r.text.includes('🚃 電車 15 分鐘・NT$47（¥230）') && r.text.includes('💰 NT$3,000') && !r.text.includes('TWD'), r.text);
check('試算表存了移動方式與車資', rows('Activities').some((a) => a.title === '先斗町晚餐' && a.travelMode === 'train' && a.travelCost === '230' && a.cost === '3000'));
r = say('改 先斗町晚餐 搭計程車');
check('只改移動方式保留分鐘數', r.text.includes('🚕 計程車 15 分鐘・NT$47（¥230）'), r.text);
r = say('改 先斗町晚餐 車資500元');
check('只改車資（台幣只顯示台幣）', r.text.includes('🚕 計程車 15 分鐘・NT$500') && !r.text.includes('¥'), r.text);
r = say('明天');
check('行程卡片顯示移動方式與車資', r.text.includes('🚕 計程車 15 分鐘・NT$500'), r.text.slice(0, 300));
r = say('導航 先斗町晚餐');
check('導航使用計程車（開車）路線', r.text.includes('先斗町晚餐') && r.quick[0].action.uri.endsWith('&travelmode=driving'), JSON.stringify(r.quick[0]));
tv = T('extractTravel_("車資230円")');
check('車資230円＝日幣', tv.travelCost === 230 && tv.travelCostCurrency === 'JPY', JSON.stringify(tv));
tv = T('extractTravel_("車資 NT$50")');
check('車資 NT$50＝台幣', tv.travelCost === 50 && tv.travelCostCurrency === 'TWD', JSON.stringify(tv));
tv = T('extractTravel_("車資¥1200")');
check('車資¥1200＝日幣', tv.travelCost === 1200 && tv.travelCostCurrency === 'JPY', JSON.stringify(tv));
check('日幣換算台幣', P('convertAmount_(1000, "JPY", "TWD", {rate: 0.2044})') === 204.4 && P('convertAmount_(100, "USD", "TWD", {rate: 0.2})') === null);
r = say('匯率');
check('LINE 查匯率', r.text.includes('臺灣銀行現金賣出') && r.text.includes('0.2044') && r.text.includes('≈ NT$204'), r.text);
say('改 先斗町晚餐 車資1000円');
r = say('預算');
check('預算把日幣車資換算成台幣並註明匯率', r.text.includes('金額皆換算成台幣：臺灣銀行現金賣出'), r.text);
check('API 匯率不需登入', api('rate', {}, '').rate.rate === 0.2044);
flags.finmindBanned = true;
run('jpyRate_.memo = undefined; fetchReferenceRate_.memo = undefined');
let fx = api('rate', {}, '').rate;
check('FinMind 被封鎖時改用國際參考匯率並記下原因', fx.source === '國際參考匯率' && fx.rate === 0.2019 && fx.note.includes('ip banned'), JSON.stringify(fx));
let calls = flags.finmindCalls;
run('jpyRate_.memo = undefined; fetchReferenceRate_.memo = undefined');
api('rate', {}, '');
check('FinMind 失敗後 6 小時內不再問', flags.finmindCalls === calls && Number(props.FINMIND_FAILED_AT) > 0);
check('網站回報離譜的匯率會被拒絕', api('reportRate', { rate: { rate: 0.5, date: '2026-10-28' } }).accepted === false);
check('網站回報合理的臺銀匯率', api('reportRate', { rate: { rate: 0.2044, date: '2026-10-28' } }).accepted === true);
fx = api('rate', {}, '').rate;
check('之後改用網站回報的臺銀匯率', fx.source === '臺灣銀行現金賣出' && fx.rate === 0.2044, JSON.stringify(fx));
delete props.FINMIND_FAILED_AT;
calls = flags.finmindCalls;
run('jpyRate_.memo = undefined');
check('有網站回報的匯率時不問 FinMind', api('rate', {}, '').rate.rate === 0.2044 && flags.finmindCalls === calls);
check('回報匯率需要登入', api('reportRate', { rate: { rate: 0.2044, date: '2026-10-28' } }, '').status === 401);
flags.finmindBanned = false;
run('jpyRate_.memo = undefined');
r = say('預算');
check('車資算進預算的交通類', r.text.includes('🚆 交通') && /預估花費：NT\$[\d,]+/.test(r.text), r.text);

check('台幣只顯示台幣', P('showMoney_(500, "TWD")') === 'NT$500');
check('外幣顯示台幣為主', P('showMoney_(1000, "JPY")') === 'NT$204（¥1,000）');
check('其他幣別用國際參考匯率換算', P('showMoney_(10, "USD")').startsWith('NT$3'), P('showMoney_(10, "USD")'));

/* ---------- 網站 API ---------- */
let res = api('list', {});
check('API list', res.ok && res.trips.length === 1 && res.journal.length === 4, JSON.stringify(res).slice(0, 300));
const trip = res.trips[0];
check('API 無 token → 401', api('list', {}, '').status === 401);
check('API 錯誤 token → 401', api('list', {}, 'bad').status === 401);

trip.notes = '從網站修改';
res = api('saveTrip', { trip, baseUpdatedAt: trip.updatedAt });
check('API saveTrip', res.ok && res.updatedAt, JSON.stringify(res));
const stale = api('saveTrip', { trip, baseUpdatedAt: trip.updatedAt });
check('API 舊版本 → 409', stale.status === 409, JSON.stringify(stale));
check('API 別人的旅程 → 403', api('saveTrip', { trip, baseUpdatedAt: res.updatedAt }, 'good:U2').status === 403);

/* ---------- 預算：帳戶以人為單位（每人各有台幣、日幣帳戶），每筆可指定扣哪個帳戶 ---------- */
{
  let t1 = api('list', {}).trips.find((x) => x.id === trip.id);
  const meKey = t1.members.find((m) => m.me).key;
  check('帳戶預算：還沒有人設定過是空的（沿用舊的總預算）', t1.accounts && Object.keys(t1.accounts).length === 0, JSON.stringify(t1.accounts));
  const d0 = Object.keys(t1.days).find((d) => t1.days[d].length);
  const a0 = t1.days[d0][0];
  t1.accounts = { me: { TWD: 20000, JPY: 50000 } };
  a0.account = 'TWD';
  t1.shopping = (t1.shopping || []).concat([{ id: 'acct-s1', text: '帳戶測試', price: 100, priceCurrency: 'TWD', quantity: 1, payment: 'pre', paidBy: '', splitWith: [], account: 'JPY' }]);
  t1.expenses = (t1.expenses || []).concat([{ id: 'acct-e1', title: '帳戶測試', amount: 1000, currency: 'JPY', paidBy: '', splitWith: [], settled: false, account: 'TWD' }]);
  res = api('saveTrip', { trip: t1, baseUpdatedAt: t1.updatedAt });
  t1 = api('list', {}).trips.find((x) => x.id === trip.id);
  const mine = () => t1.accounts[meKey] || {};
  check('帳戶預算（自己的）與扣款帳戶存得起來', res.ok && mine().TWD === 20000 && mine().JPY === 50000 && t1.days[d0].find((x) => x.id === a0.id).account === 'TWD'
    && t1.shopping.find((x) => x.id === 'acct-s1').account === 'JPY' && t1.expenses.find((x) => x.id === 'acct-e1').account === 'TWD',
    JSON.stringify([t1.accounts, t1.days[d0].find((x) => x.id === a0.id).account]));
  check('帳戶預算不外流 LINE userId', !JSON.stringify(t1.accounts).includes('U1'));
  // 舊版網頁沒有這些欄位：存檔時不能被清掉
  const old = JSON.parse(JSON.stringify(t1));
  delete old.accounts;
  Object.values(old.days).flat().forEach((x) => { delete x.account; });
  old.shopping.forEach((x) => { delete x.account; delete x.payment; delete x.quantity; delete x.priceCurrency; delete x.paidBy; delete x.splitWith; });
  old.expenses.forEach((x) => { delete x.account; });
  old.notes = '舊版網頁存檔';
  res = api('saveTrip', { trip: old, baseUpdatedAt: t1.updatedAt });
  t1 = api('list', {}).trips.find((x) => x.id === trip.id);
  check('舊版網頁存檔：帳戶預算與扣款帳戶沿用原本的', res.ok && t1.notes === '舊版網頁存檔' && mine().TWD === 20000 && mine().JPY === 50000 && t1.days[d0].find((x) => x.id === a0.id).account === 'TWD'
    && t1.shopping.find((x) => x.id === 'acct-s1').account === 'JPY' && t1.expenses.find((x) => x.id === 'acct-e1').account === 'TWD');
  // 第 48 版網頁送的是整趟一組（budgetTwd／budgetJpy）：當成存檔者自己的
  const v48 = JSON.parse(JSON.stringify(t1));
  delete v48.accounts;
  v48.budgetTwd = 25000;
  v48.budgetJpy = 50000;
  res = api('saveTrip', { trip: v48, baseUpdatedAt: t1.updatedAt });
  t1 = api('list', {}).trips.find((x) => x.id === trip.id);
  check('第 48 版網頁的整趟預算當成存檔者自己的帳戶', res.ok && mine().TWD === 25000 && mine().JPY === 50000, JSON.stringify(t1.accounts));
  // 測試用的購物與記帳拿掉，不影響後面的預算測試
  t1.shopping = t1.shopping.filter((x) => x.id !== 'acct-s1');
  t1.expenses = t1.expenses.filter((x) => x.id !== 'acct-e1');
  t1.accounts[meKey] = { TWD: 20000, JPY: 50000 };
  res = api('saveTrip', { trip: t1, baseUpdatedAt: t1.updatedAt });
  check('扣款帳戶只收 TWD／JPY', P('cleanAccount_("USD")') === '' && P('cleanAccount_("JPY")') === 'JPY');
  r = say('預算');
  check('LINE 預算：列出台幣帳戶與日幣帳戶', /台幣帳戶：預算 NT\$20,000｜已用 NT\$[\d,]+/.test(r.text) && /日幣帳戶：預算 ¥50,000｜已用 ¥[\d,]+｜剩 ¥[\d,]+/.test(r.text) && r.text.includes('總預算（合計）：NT$') && !r.text.includes('你的帳戶'), r.text);
}

res = api('addJournal', { entry: { date: '2026-10-29', text: '網站寫的日誌' } });
check('API addJournal', res.ok && res.entry.id && res.entry.tripId);
check('API deleteJournal', api('deleteJournal', { id: res.entry.id }).ok);
const photo = api('list', {}).journal.find((j) => j.type === 'image');
check('API photo', api('photo', { fileId: photo.fileId }).dataUrl.startsWith('data:image/jpeg;base64,'));
check('API 別人的照片 → 404', api('photo', { fileId: photo.fileId }, 'good:U2').status === 404);

ctx.__req = { parameter: { src: 'line', key: 'wrong' }, postData: { contents: '{"events":[]}' } };
check('Webhook 金鑰錯誤 → forbidden', run('doPost(__req)').s === 'forbidden');

props.ALLOWED_USERS = 'U9';
r = say('今天');
check('ALLOWED_USERS 限制', r.text.includes('私人使用'), r.text);
props.ALLOWED_USERS = '';


/* ---------- 旅伴（共用旅程） ---------- */
check('資料表已自動升級', ['Members', 'Users'].every((n) => H.sheets[n]) && H.sheets.Trips.data[0].includes('inviteCode') && H.sheets.Trips.data[0].includes('shopping') && H.sheets.Trips.data[0].includes('places') && H.sheets.Shopping && H.sheets.Views && H.sheets.Activities.data[0].includes('costCurrency') && H.sheets.Activities.data[0].includes('paidBy') && H.sheets.Trips.data[0].includes('bookings') && H.sheets.Users.data[0].includes('sessionsFrom') && H.sheets.Trips.data[0].includes('accounts') && H.sheets.Activities.data[0].includes('account') && H.sheets.Shopping.data[0].includes('account') && props.SCHEMA_VERSION === '15');
check('第一次互動就記下 LINE 名稱', rows('Users').some((u) => u.userId === 'U1' && u.name === 'Name-U1'));
r = say('邀請');
const code = (r.text.match(/加入 ([A-Z0-9]{6})/) || [])[1];
check('邀請產生邀請碼與連結', code && r.text.includes('https://line.me/R/oaMessage/%40839jhulx/?') && r.text.includes('https://line.me/R/ti/p/%40839jhulx'), r.text);
check('邀請有「分享給旅伴」按鈕', r.quick[0].action.uri.startsWith('https://line.me/R/share?text='));
check('再邀請一次邀請碼不變', say('邀請').text.includes(`加入 ${code}`));
r = say(`加入 ${code.toLowerCase()}`, 'U2');
check('旅伴用邀請碼加入（大小寫皆可）', r.text.includes('已加入「京都」') && r.text.includes('Name-U1、Name-U2'), r.text);
check('重複加入不會重複成員', say(`加入 ${code}`, 'U2').text.includes('已經在') && rows('Members').length === 1);
check('錯誤邀請碼', say('加入 ZZZ999', 'U2').text.includes('找不到邀請碼'));
r = say('今天', 'U2');
check('旅伴看得到行程', r.msgs[0].type === 'flex' && r.text.includes('清水寺'), r.text.slice(0, 200));
r = say('新增 今天 15:00 金閣寺 @金閣寺', 'U2');
check('旅伴可以新增行程', r.text.includes('金閣寺'), r.text);
check('主人看得到旅伴新增的行程', say('今天').text.includes('金閣寺'));
check('旅伴新增後主人仍是擁有者', rows('Trips')[0].userId === 'U1');
say('日誌 金閣寺好美', 'U2');
r = say('日誌');
check('共用日誌標註作者', r.text.includes('Name-U2：金閣寺好美') && r.text.includes('抹茶超好喝') && !r.text.includes('Name-U1：'), r.text);
r = say('成員', 'U2');
check('成員名單', r.text.includes('👑 Name-U1') && r.text.includes('Name-U2（你）') && r.quick.some((q) => q.action.label === '退出旅程'), r.text);
r = say('成員');
check('主人的成員名單有移除按鈕', r.quick.some((q) => q.action.label === '移除 Name-U2'));
check('非主人不能移除成員', say('移除成員 Name-U1', 'U2').text.includes('只有旅程主人'));
check('「加入 Costco」仍是新增行程', say('加入 今天 Costco').text.includes('已新增'));

res = api('list', {}, 'good:U2');
const shared = res.trips[0];
check('API：旅伴拿到共用旅程與角色', shared.role === 'editor' && shared.members.length === 2 && shared.members.find((m) => m.me).name === 'Name-U2', JSON.stringify(shared.members));
check('API：不外流其他人的 LINE userId', !JSON.stringify(res).includes('"U1"'));
check('API：旅伴看得到共用日誌與照片', res.journal.some((j) => j.author === 'Name-U1' && !j.mine) && api('photo', { fileId: res.journal.find((j) => j.type === 'image').fileId }, 'good:U2').ok);
res = api('saveTrip', { trip: shared, baseUpdatedAt: shared.updatedAt }, 'good:U2');
check('API：旅伴可以存檔', res.ok, JSON.stringify(res));
{
  // 帳戶以人為單位：旅伴只能改自己的，改不到主人的
  const u1key = shared.members.find((m) => !m.me).key;
  const u2own = shared.members.find((m) => m.me).key;
  const before = api('list', {}).trips[0].accounts;
  const t2 = api('list', {}, 'good:U2').trips[0];
  t2.accounts = { ...t2.accounts, [u1key]: { TWD: 1, JPY: 1 }, [u2own]: { TWD: 8000, JPY: 30000 } };
  res = api('saveTrip', { trip: t2, baseUpdatedAt: t2.updatedAt }, 'good:U2');
  const after = api('list', {}).trips[0].accounts;
  check('帳戶：旅伴只能改自己的，主人的不變', res.ok && JSON.stringify(after[u1key]) === JSON.stringify(before[u1key]) && after[u2own].TWD === 8000 && after[u2own].JPY === 30000, JSON.stringify([before, after]));
  r = say('預算');
  check('LINE 預算（共用旅程）：先列自己的，再列旅伴的', r.text.includes('你的帳戶：') && r.text.includes('Name-U2的帳戶：') && r.text.includes('預算 ¥30,000'), r.text);
}
check('API：外人不能存檔', api('saveTrip', { trip: shared, baseUpdatedAt: res.updatedAt }, 'good:U3').status === 403);
const ownerView = api('list', {}).trips[0];
const u2key = ownerView.members.find((m) => m.name === 'Name-U2').id;
check('API：旅伴不能刪別人的日誌', api('deleteJournal', { id: api('list', {}, 'good:U2').journal.find((j) => !j.mine).id }, 'good:U2').status === 403);
res = api('invite', { tripId: shared.id }, 'good:U2');
check('API：旅伴也能產生邀請', res.ok && res.code === code && res.text.includes('Name-U2 邀請你'), JSON.stringify(res));

r = say('移除成員 Name-U2');
check('移除成員先確認', r.text.includes('確定要把 Name-U2 移出'), r.text);
r = postback(JSON.parse(r.quick[0].action.data));
check('主人移除成員', r.text.includes('已將 Name-U2 移出') && say('今天', 'U2').text.includes('還沒有任何旅程'), r.text);
check('被移除後舊邀請碼失效', say(`加入 ${code}`, 'U2').text.includes('找不到邀請碼'));
const code2 = api('invite', { tripId: shared.id }).code;
check('重新邀請會換新的邀請碼', /^[A-Z0-9]{6}$/.test(code2) && code2 !== code, code2);
say(`加入 ${code2}`, 'U2');
check('API：旅伴刪除旅程＝退出', api('deleteTrip', { id: shared.id }, 'good:U2').result === 'left' && api('list', {}).trips.length === 1);
check('自己退出不會換邀請碼', say(`加入 ${code2}`, 'U2').text.includes('已加入'));
check('API：主人用成員代號移除', api('removeMember', { tripId: shared.id, member: u2key }).ok && api('list', {}, 'good:U2').trips.length === 0);
r = say('退出旅程');
check('主人不能退出自己的旅程', r.text.includes('你是「京都」的主人'), r.text);

const evilId = '"><img src=x onerror=alert(1)>';
const mine = api('list', {}).trips[0];
check('API：旅程 id 含特殊字元會被拒絕', api('saveTrip', { trip: { ...mine, id: evilId } }).status === 400);
mine.days[mine.startDate] = [{ id: evilId, title: '測試' }];
mine.packing = [{ id: evilId, text: '測試', done: false }];
res = api('saveTrip', { trip: mine, baseUpdatedAt: mine.updatedAt });
check('API：行程與行李的 id 含特殊字元會換成新的', res.ok && !JSON.stringify(api('list', {}).trips[0]).includes('onerror'), JSON.stringify(res));
res = api('addJournal', { entry: { id: evilId, date: mine.startDate, text: '測試' } });
check('API：日誌 id 含特殊字元會換成新的', res.ok && /^[\w-]+$/.test(res.entry.id), JSON.stringify(res));

/* ---------- 購物清單 ---------- */
const shopTrip = () => api('list', {}).trips[0];
r = say('購物清單');
check('購物清單是空的時有教學', r.text.includes('還是空的') && r.text.includes('買 明天'), r.text);
say('新增 明天 14:00 錦市場');
r = say('買 明天 抹茶粉、八橋');
check('買：記在指定的那一天', r.text.includes('已加入') && r.text.includes('10/30') && shopTrip().shopping.length === 2 && shopTrip().shopping.every((s) => s.date === '2026-10-30' && !s.done), r.text);
r = say('買 面膜 @錦市場');
const nishiki = shopTrip().days['2026-10-30'].find((a) => a.title === '錦市場');
check('買 @行程：記在那個行程', r.text.includes('錦市場') && shopTrip().shopping.find((s) => s.text === '面膜').activityId === nishiki.id, r.text);
r = say('買 牙刷');
check('沒寫日期就不指定', r.text.includes('不指定') && shopTrip().shopping.find((s) => s.text === '牙刷').date === '', r.text);
r = say('明天');
check('看某一天的行程會列出要買的東西', r.text.includes('🛒 要買：抹茶粉、八橋、面膜') && !r.text.includes('牙刷'), r.text);
flags.failFlex = true;
check('純文字版也會列出要買的東西', say('明天').text.includes('🛒 要買：抹茶粉、八橋、面膜'));
flags.failFlex = false;
r = say('買到 抹茶粉');
check('買到：打勾並回報剩下幾樣', r.text.includes('買到了：抹茶粉') && r.text.includes('還有 3 樣') && shopTrip().shopping.find((s) => s.text === '抹茶粉').done, r.text);
check('買到的不再出現在當天行程', !say('明天').text.includes('抹茶粉'));
r = say('不買 八橋');
check('不買：從清單拿掉', r.text.includes('拿掉：八橋') && !shopTrip().shopping.some((s) => s.text === '八橋'), r.text);
r = say('改 錦市場 到 今天');
r = say('明天要買什麼');
check('行程改到別天，東西跟著走', !r.text.includes('面膜') && say('今天要買什麼').text.includes('☐ 面膜（錦市場）'), r.text);
r = say('購物清單');
check('購物清單依天分組', r.text.includes('已買 1 / 3') && r.text.includes('【Day 2・10/29') && r.text.includes('【不指定日期】') && r.text.includes('☑ 抹茶粉'), r.text);
check('買到找不到的東西', say('買到 火箭').text.includes('找不到'));
check('「買伴手禮幾點」仍是查詢', !say('買伴手禮幾點').text.includes('已加入'));
let st = shopTrip();
st.shopping.push({ id: evilIdShop(), text: '壞東西', date: '2099-01-01', activityId: 'nope', done: 1 }, { id: 'ok-1', text: '  ', date: '', activityId: '' });
res = api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });
st = shopTrip();
const bad = st.shopping.find((s) => s.text === '壞東西');
check('API：購物清單會清理不合法的資料', res.ok && st.shopping.length === 4 && bad.date === '' && bad.activityId === '' && bad.done === true && /^[\w-]+$/.test(bad.id), JSON.stringify(st.shopping));
function evilIdShop() { return '"><img src=x onerror=alert(1)>'; }
say('刪除 錦市場'); postback({ a: 'del', id: nishiki.id });
check('行程被刪掉後，東西留在原本那一天', shopDateOf('面膜') === '2026-10-29', shopDateOf('面膜'));
function shopDateOf(text) { ctx.__t = shopTrip(); ctx.__s = ctx.__t.shopping.find((s) => s.text === text); return run('shopDate_(__t, __s)'); }

/* ---------- 購物清單金額，計入預算 ---------- */
check('購物項目解析金額', T('splitShopItems_("抹茶粉 1,000円、八橋 $300，面膜 250、牙刷")').map((x) => `${x.text}:${x.cost}:${x.currency}`).join('|') === '抹茶粉:1000:JPY|八橋:300:|面膜:250:|牙刷:null:');
const budgetOf = () => Number((say('預算').text.match(/預估花費：NT\$([\d,]+)/) || [])[1].replace(/,/g, ''));
const shopCat = () => Number(((say('預算').text.match(/購物 NT\$([\d,]+)/) || [])[1] || '0').replace(/,/g, ''));
const near = (a, b) => Math.abs(a - b) <= 1; // 畫面上的金額四捨五入到整數
const before = budgetOf();
const shopBefore = shopCat();
r = say('買 今天 茶碗 1,000円、和菓子 300');
check('買：金額寫日幣會換算、沒寫幣別用旅程幣別', r.text.includes('☐ 茶碗 NT$204（由 ¥1,000 換算）') && r.text.includes('☐ 和菓子 NT$300') && r.text.includes('已計入預算')
  && shopTrip().shopping.find((s) => s.text === '茶碗').price === 204.4 && shopTrip().shopping.find((s) => s.text === '和菓子').price === 300, r.text);
check('購物金額計入預算與購物分類', near(budgetOf() - before, 504.4) && near(shopCat() - shopBefore, 504.4), `${before} → ${budgetOf()}，購物 ${shopBefore} → ${shopCat()}`);
r = say('購物清單');
check('購物清單顯示金額與合計', r.text.includes('☐ 茶碗 NT$204') && r.text.includes('預估 NT$504（已計入預算），其中已買 NT$0'), r.text);
r = say('買到 茶碗 900円');
check('買到時可以順便改成實際金額', r.text.includes('買到了：茶碗 NT$184（由 ¥900 換算）') && shopTrip().shopping.find((s) => s.text === '茶碗').price === 183.96 && near(budgetOf() - before, 483.96), r.text);
check('不買之後預算扣回來', say('不買 和菓子').text.includes('拿掉：和菓子') && near(budgetOf() - before, 183.96));
st = shopTrip();
st.shopping.find((s) => s.text === '茶碗').price = -5;
api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });
check('API：購物金額不合法會歸零', shopTrip().shopping.find((s) => s.text === '茶碗').price === 0);

/* ---------- 購物清單依 LINE 帳號分開 ---------- */
const kyoto = shopTrip();
const mineBefore = JSON.stringify(kyoto.shopping);
say(`加入 ${api('invite', { tripId: kyoto.id }).code}`, 'U2');
const tripOf = (user) => api('list', {}, `good:${user}`).trips.find((t) => t.id === kyoto.id);
check('自己的清單是空的；旅伴的另外列在「別人的」那一區', kyoto.shopping.length > 0 && tripOf('U2').shopping.length === 0 && say('購物清單', 'U2').text.includes('還是空的')
  && tripOf('U2').othersShopping.length === 1 && tripOf('U2').othersShopping[0].name === 'Name-U1' && tripOf('U2').othersShopping[0].items.length === kyoto.shopping.length);
r = say('買 今天 U2的東西 100', 'U2');
check('旅伴加的東西只在自己那份', r.text.includes('已加入') && tripOf('U2').shopping.map((s) => s.text).join() === 'U2的東西' && JSON.stringify(tripOf('U1').shopping) === mineBefore, r.text);
check('查當天行程只列出自己要買的', say('今天', 'U2').text.includes('🛒 要買：U2的東西') && !say('今天').text.includes('U2的東西'));
const u2budget = Number(say('預算', 'U2').text.match(/購物 NT\$([\d,]+)/)[1].replace(/,/g, ''));
check('預算的購物金額是整趟的（2026-11-15 起旅伴的也算）', u2budget === 100 && shopCat() === 100, `U2 ${u2budget}／U1 ${shopCat()}`);
let u2trip = tripOf('U2');
u2trip.shopping.push({ id: 'u2-web', text: '網站加的', date: '', activityId: '', price: 50 });
res = api('saveTrip', { trip: u2trip, baseUpdatedAt: u2trip.updatedAt }, 'good:U2');
check('旅伴在網站存檔不會動到別人的購物清單', res.ok && tripOf('U2').shopping.length === 2 && JSON.stringify(tripOf('U1').shopping) === mineBefore);
check('買到別人的東西會找不到', say('買到 U2的東西').text.includes('找不到') && !tripOf('U2').shopping[0].done);
// 看得到別人的，但改不了
const seen = tripOf('U1').othersShopping;
check('看得到旅伴的清單，依人分組、不外流 LINE userId', seen.length === 1 && seen[0].name === 'Name-U2' && seen[0].items.map((s) => s.text).sort().join() === 'U2的東西,網站加的' && !JSON.stringify(seen).includes('"U2"'), JSON.stringify(seen));
r = say('購物清單');
check('LINE：我的清單之後，分段列出旅伴的', r.text.includes('我的購物清單') && r.text.includes('👤 Name-U2 的購物清單（已買 0 / 2）') && r.text.includes('☐ U2的東西') && r.text.indexOf('我的購物清單') < r.text.indexOf('👤 Name-U2'), r.text);
check('LINE：指定日期時旅伴的也只列那天', say('今天要買什麼').text.includes('U2的東西') && !say('今天要買什麼').text.includes('網站加的') && !say('明天要買什麼').text.includes('U2的東西'));
let tamper = tripOf('U1');
tamper.othersShopping[0].items = [{ id: 'hack', text: '被亂改' }];
tamper.shopping.push({ id: tamper.othersShopping[0].items[0].id, text: '想蓋掉別人的' });
const u2Before = JSON.stringify(tripOf('U2').shopping);
res = api('saveTrip', { trip: tamper, baseUpdatedAt: tamper.updatedAt });
check('改不了旅伴的清單：存檔只會動到自己的', res.ok && JSON.stringify(tripOf('U2').shopping) === u2Before && tripOf('U1').othersShopping[0].items.length === 2, JSON.stringify(tripOf('U2').shopping));
say('不買 想蓋掉別人的');
const u2file = api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }, 'good:U2').fileId;
u2trip = tripOf('U2');
u2trip.shopping[0].fileId = u2file;
api('saveTrip', { trip: u2trip, baseUpdatedAt: u2trip.updatedAt }, 'good:U2');
check('旅伴的照片：同旅程看得到，外人看不到', !!api('shopPhotos', { fileIds: [u2file] }).photos[u2file] && Object.keys(api('shopPhotos', { fileIds: [u2file] }, 'good:U3').photos).length === 0);
let mineU1 = tripOf('U1');
mineU1.shopping.push({ id: 'steal-1', text: '拿旅伴的照片', fileId: u2file });
api('saveTrip', { trip: mineU1, baseUpdatedAt: mineU1.updatedAt });
check('看得到不代表能拿來用：不能把旅伴的照片掛到自己的項目', tripOf('U1').shopping.find((s) => s.id === 'steal-1').fileId === '' && files.find((f) => f.id === u2file).trashed === false);
say('不買 拿旅伴的照片');
check('試算表每一列都記了是誰的', rows('Shopping').filter((s) => s.tripId === kyoto.id).every((s) => ['U1', 'U2'].includes(s.userId)) && rows('Shopping').filter((s) => s.userId === 'U2').length === 2);
// 舊版資料（存在 Trips.shopping）升級後歸給旅程主人
const col = H.sheets.Trips.data[0].indexOf('shopping');
const tripRowNo = H.sheets.Trips.data.findIndex((row) => row[0] === kyoto.id);
H.sheets.Trips.data[tripRowNo][col] = JSON.stringify([{ id: 'old-1', text: '舊版的東西', date: '2026-10-29', activityId: '', price: 70, done: true }]);
props.SCHEMA_VERSION = '6';
check('舊版購物清單升級後歸給旅程主人', tripOf('U1').shopping.some((s) => s.id === 'old-1' && s.text === '舊版的東西' && s.price === 70 && s.done) && !tripOf('U2').shopping.some((s) => s.id === 'old-1')
  && H.sheets.Trips.data[tripRowNo][col] === '' && props.SCHEMA_VERSION === '15');
props.SCHEMA_VERSION = '6';
H.sheets.Trips.data[tripRowNo][col] = JSON.stringify([{ id: 'old-1', text: '舊版的東西' }]);
check('重複升級不會產生重複的項目', tripOf('U1').shopping.filter((s) => s.id === 'old-1').length === 1);
say('不買 舊版的東西');
api('deleteTrip', { id: kyoto.id }, 'good:U2');
check('退出旅程後主人的購物清單不受影響', JSON.stringify(tripOf('U1').shopping) === mineBefore);
check('退出的人不再出現在旅伴清單裡，照片也讀不到', tripOf('U1').othersShopping.length === 0 && Object.keys(api('shopPhotos', { fileIds: [u2file] }).photos).length === 0);

/* ---------- 購物清單的照片與備註 ---------- */
const png = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
check('上傳照片需要登入', api('uploadShopImage', { dataUrl: png }, '').status === 401);
check('不是圖片或太大的不能上傳', api('uploadShopImage', { dataUrl: 'data:text/html;base64,PGI+' }).status === 400 && api('uploadShopImage', { dataUrl: `data:image/jpeg;base64,${'A'.repeat(2900000)}` }).status === 400);
res = api('uploadShopImage', { dataUrl: png });
const shopFile = res.fileId;
check('上傳照片：存進購物照片資料夾並回傳檔案 id', res.ok && files.some((f) => f.id === shopFile && f.folderId === 'folder-旅程手帖購物清單照片' && f.sharing === null), JSON.stringify(res));
say('買 今天 眉筆 1200');
st = shopTrip();
Object.assign(st.shopping.find((s) => s.text === '眉筆'), { note: '  深咖 ×2，記得比價  ', fileId: shopFile });
res = api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });
let brow = shopTrip().shopping.find((s) => s.text === '眉筆');
check('存檔：備註與照片跟著購物項目', res.ok && brow.note === '深咖 ×2，記得比價' && brow.fileId === shopFile, JSON.stringify(brow));
check('讀照片：只拿得到自己的', api('shopPhotos', { fileIds: [shopFile, 'not-mine-000000'] }).photos[shopFile].startsWith('data:image/jpeg;base64,') && Object.keys(api('shopPhotos', { fileIds: [shopFile] }, 'good:U3').photos).length === 0);
r = say('購物清單');
check('LINE 的購物清單顯示備註與照片記號', r.text.includes('眉筆 📷 NT$1,200') && r.text.includes('📝 深咖 ×2，記得比價'), r.text);
r = say('買到 眉筆');
check('LINE 操作後備註與照片還在', shopTrip().shopping.find((s) => s.text === '眉筆').fileId === shopFile && shopTrip().shopping.find((s) => s.text === '眉筆').note === '深咖 ×2，記得比價');
// 別人拿我的檔案 id 來用：存不進去，也讀不到
const u3trip = mkTripForPhoto();
function mkTripForPhoto() { return { id: 'u3-photo', name: 'U3 的', startDate: '2026-12-01', endDate: '2026-12-02', days: {}, packing: [], shopping: [{ id: 'x1', text: '偷照片', fileId: shopFile, note: 'n' }] }; }
api('saveTrip', { trip: u3trip }, 'good:U3');
const u3item = api('list', {}, 'good:U3').trips.find((t) => t.id === 'u3-photo').shopping[0];
check('不能把別人的照片掛到自己的清單', u3item.fileId === '' && u3item.note === 'n' && Object.keys(api('shopPhotos', { fileIds: [shopFile] }, 'good:U3').photos).length === 0, JSON.stringify(u3item));
api('deleteTrip', { id: 'u3-photo' }, 'good:U3');
check('別人刪旅程不會動到我的照片', files.find((f) => f.id === shopFile).trashed === false);
// 換照片、刪項目：舊照片丟到垃圾桶
const shopFile2 = api('uploadShopImage', { dataUrl: png }).fileId;
st = shopTrip();
st.shopping.find((s) => s.text === '眉筆').fileId = shopFile2;
api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });
check('換照片：舊的丟到垃圾桶', files.find((f) => f.id === shopFile).trashed === true && files.find((f) => f.id === shopFile2).trashed === false && shopTrip().shopping.find((s) => s.text === '眉筆').fileId === shopFile2);
say('不買 眉筆');
check('刪掉項目：照片也丟到垃圾桶', files.find((f) => f.id === shopFile2).trashed === true);

/* ---------- 雲端硬碟的資料夾被搬動、丟掉或刪除 ---------- */
const lastFolder = () => files[files.length - 1].folderId;
api('uploadShopImage', { dataUrl: png });
check('資料夾還在（改名或搬位置不影響 id）：繼續存到同一個', lastFolder() === 'folder-旅程手帖購物清單照片' && props.SHOP_FOLDER_ID === 'folder-旅程手帖購物清單照片');
flags.trashedFolders = ['folder-旅程手帖購物清單照片'];
res = api('uploadShopImage', { dataUrl: png });
check('資料夾被丟到垃圾桶：自動建新的，上傳照常成功', res.ok && lastFolder() === 'folder-旅程手帖購物清單照片-2' && props.SHOP_FOLDER_ID === 'folder-旅程手帖購物清單照片-2', `${JSON.stringify(res)} ${lastFolder()}`);
flags.missingFolders = ['folder-旅程手帖購物清單照片-2', 'folder1', 'old-export-folder'];
props.EXPORT_FOLDER_ID = 'old-export-folder';
res = api('uploadShopImage', { dataUrl: png });
check('資料夾被永久刪除：自動建新的，上傳照常成功', res.ok && lastFolder() === 'folder-旅程手帖購物清單照片-3', `${JSON.stringify(res)} ${lastFolder()}`);
sent.length = 0;
ctx.__ev = { events: [{ type: 'message', replyToken: 'r', source: { userId: 'U1' }, message: { type: 'image', id: 'm-folder' } }] };
run('__clearCache()'); hook();
check('日誌照片的資料夾被刪除：自動建新的，照片照常記錄', lastReply().text.includes('已把 1 張照片') && lastFolder() === 'folder-旅程手帖日誌照片' && props.PHOTO_FOLDER_ID === 'folder-旅程手帖日誌照片', `${lastReply().text} ${lastFolder()}`);
r = say('匯出');
check('匯出的資料夾被刪除：自動建新的，照常匯出', r.text.includes('已匯出') && lastFolder() === 'folder-旅程手帖匯出' && props.EXPORT_FOLDER_ID === 'folder-旅程手帖匯出', `${r.text.slice(0, 60)} ${lastFolder()}`);
// 新建的資料夾放在試算表所在的資料夾裡（使用者把東西整理到「旅遊」）
check('試算表在最上層時，新資料夾也建在最上層', H.folderParents['folder-旅程手帖購物清單照片-3'] === '');
flags.sheetParent = 'travel-folder';
flags.missingFolders.push('folder-旅程手帖購物清單照片-3');
res = api('uploadShopImage', { dataUrl: png });
check('試算表在「旅遊」裡：新資料夾建在同一個資料夾', res.ok && lastFolder() === 'folder-旅程手帖購物清單照片-4' && H.folderParents['folder-旅程手帖購物清單照片-4'] === 'travel-folder', `${lastFolder()} in ${H.folderParents[lastFolder()]}`);
flags.trashedFolders = ['travel-folder']; flags.missingFolders.push('folder-旅程手帖購物清單照片-4');
res = api('uploadShopImage', { dataUrl: png });
check('「旅遊」資料夾在垃圾桶裡：改建在最上層', res.ok && H.folderParents[lastFolder()] === '', `${lastFolder()} in ${H.folderParents[lastFolder()]}`);
flags.sheetMissing = true; flags.missingFolders.push(lastFolder());
res = api('uploadShopImage', { dataUrl: png });
check('查不到試算表的位置：改建在最上層，上傳照常成功', res.ok && H.folderParents[lastFolder()] === '', JSON.stringify(res));
flags.sheetMissing = false; flags.sheetParent = '';
flags.trashedFolders = []; flags.missingFolders = [];
api('deleteJournal', { id: api('list', {}).journal.filter((j) => j.type === 'image').pop().id });

/* ---------- 待去清單 ---------- */
r = say('待去清單');
check('待去清單是空的時有教學', r.text.includes('還是空的') && r.text.includes('想去 '), r.text);
r = say('想去 淺草寺、晴空塔，上野動物園');
check('想去：一次加好幾個', r.text.includes('已加入') && shopTrip().places.map((p) => p.name).join() === '淺草寺,晴空塔,上野動物園' && shopTrip().places.every((p) => p.geo === '' && p.lat === ''), r.text);
r = say('想去 淺草寺、築地市場');
check('想去：重複的不會再加', r.text.includes('已經有的：淺草寺') && shopTrip().places.length === 4, r.text);
check('「想去哪」仍是查詢', !say('明天想去哪').text.includes('已加入'));
check('旅伴看得到同一份待去清單', tripOf('U1').places.length === 4 && say('待去清單').text.includes('・ 築地市場'));
// 網站整理後存回定位結果，並把其中一個排進行程
st = shopTrip();
const day2 = st.days['2026-10-29'];
Object.assign(st.places[0], { geo: 'ok', lat: 35.7134031, lng: 139.7955261, area: '臺東區', geoName: '淺草寺', activityId: day2[0].id });
Object.assign(st.places[2], { geo: 'ok', lat: 35.7163, lng: 139.7714, area: '臺東區', geoName: '上野動物園' });
Object.assign(st.places[1], { geo: 'none', address: '  東京都墨田區押上1-1-2  ', mapUrl: 'javascript:alert(1)' });
Object.assign(st.places[2], { mapUrl: 'https://maps.app.goo.gl/abc123' });
Object.assign(st.places[3], { geo: 'ok', lat: 999, lng: 139, area: '壞資料', activityId: 'nope' });
res = api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });
st = shopTrip();
check('API：待去清單存回定位結果並清理不合法的資料', res.ok && st.places[0].geo === 'ok' && st.places[0].lat === 35.713403 && st.places[0].activityId === day2[0].id
  && st.places[1].geo === 'none' && st.places[1].address === '東京都墨田區押上1-1-2' && st.places[1].mapUrl === '' && st.places[2].mapUrl === 'https://maps.app.goo.gl/abc123' && st.places[3].geo === '' && st.places[3].lat === '' && st.places[3].area === '' && st.places[3].activityId === '', JSON.stringify(st.places));
r = say('待去清單');
check('待去清單：依區域分組並標示已排入', r.text.includes('【臺東區】') && r.text.includes('✅ 淺草寺（已排入 Day 2）') && r.text.includes('・ 上野動物園') && r.text.includes('【還沒整理】') && r.text.includes('4 個，已排入行程 1 個'), r.text);
r = say('不去 晴空塔、火星');
check('不去：拿掉並回報找不到的', r.text.includes('拿掉：晴空塔') && r.text.includes('找不到：火星') && shopTrip().places.length === 3, r.text);
st = shopTrip();
st.places = [];
api('saveTrip', { trip: st, baseUpdatedAt: st.updatedAt });

/* ---------- 行程的照片與花費幣別 ---------- */
const actTrip = () => api('list', {}).trips.find((t) => t.name === '京都');
say('新增 今天 16:30 照片測試景點');
const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const actFile = api('uploadShopImage', { dataUrl: img, kind: 'activity' }).fileId;
check('上傳行程照片：存進行程照片資料夾', files.find((f) => f.id === actFile).folderId === 'folder-旅程手帖行程照片');
let at = actTrip();
let spot = at.days['2026-10-29'].find((a) => a.title === '照片測試景點');
Object.assign(spot, { fileId: actFile, cost: 1500, costCurrency: 'JPY' });
res = api('saveTrip', { trip: at, baseUpdatedAt: at.updatedAt });
spot = actTrip().days['2026-10-29'].find((a) => a.title === '照片測試景點');
check('行程存檔：照片與花費幣別都記下來', res.ok && spot.fileId === actFile && spot.cost === 1500 && spot.costCurrency === 'JPY', JSON.stringify(spot));
check('同旅程的成員看得到行程照片，外人看不到', !!api('shopPhotos', { fileIds: [actFile] }).photos[actFile] && Object.keys(api('shopPhotos', { fileIds: [actFile] }, 'good:U3').photos).length === 0);
r = say('今天');
check('LINE 操作後行程照片還在', actTrip().days['2026-10-29'].find((a) => a.title === '照片測試景點').fileId === actFile);
check('PDF 與預算用行程自己的幣別', /NT\$3\d\d（¥1,500）/.test(run(`exportHtml_(loadTrips_('U1').find((t) => t.name === '京都'), 'x')`)));
at = actTrip();
at.days['2026-10-29'].find((a) => a.title === '照片測試景點').costCurrency = 'XXX';
at.days['2026-10-29'].find((a) => a.title === '照片測試景點').fileId = 'someone-elses-file-000';
api('saveTrip', { trip: at, baseUpdatedAt: at.updatedAt });
spot = actTrip().days['2026-10-29'].find((a) => a.title === '照片測試景點');
check('不合法的幣別、不是自己上傳的照片都不收；原本的照片丟到垃圾桶', spot.costCurrency === '' && spot.fileId === '' && files.find((f) => f.id === actFile).trashed === true, JSON.stringify(spot));
const actFile2 = api('uploadShopImage', { dataUrl: img, kind: 'activity' }).fileId;
at = actTrip(); at.days['2026-10-29'].find((a) => a.title === '照片測試景點').fileId = actFile2;
api('saveTrip', { trip: at, baseUpdatedAt: at.updatedAt });
say('刪除 照片測試景點'); postback({ a: 'del', id: actTrip().days['2026-10-29'].find((a) => a.title === '照片測試景點').id });
check('刪掉行程：照片也丟到垃圾桶', files.find((f) => f.id === actFile2).trashed === true);

/* ---------- 線上檢視連結（免登入、唯讀） ---------- */
const getPage = (params) => { run('__clearCache()'); ctx.__req = { parameter: params }; return run('doGet(__req)'); };
check('沒帶參數的 GET 還是健康檢查', getPage({}).s.includes('旅程手帖 API 運作中') && run('doGet()').s.includes('運作中'));
const vTrip = shopTrip();
say('新增 今天 21:00 <b>夜景</b> @京都塔');
say('買 今天 檢視頁測試用 100');
res = api('viewLink', { tripId: vTrip.id });
const viewToken = (res.url || '').split('?view=')[1];
check('產生連結：指到網站、帶 40 碼代碼，再要一次是同一個', res.ok && /^[a-f0-9]{40}$/.test(viewToken) && res.url.startsWith('https://froststin.github.io/travel/?view=') && api('viewLink', { tripId: vTrip.id }).url === res.url, JSON.stringify(res));
let vd = api('view', { token: viewToken }, '');
check('檢視資料：不用登入，憑代碼拿到行程與分享者自己的購物清單', vd.ok && vd.trip.id === vTrip.id && vd.trip.shopping.some((s) => s.text === '檢視頁測試用') && Object.values(vd.trip.days).flat().some((a) => a.title === '<b>夜景</b>') && Array.isArray(vd.journal), JSON.stringify(vd).slice(0, 200));
check('檢視資料：旅伴的清單只帶有填誰付的或分給別人的（分帳用）、不外流 LINE userId 與成員代號', (vd.trip.othersShopping || []).every((g) => g.items.every((x) => x.paidBy || x.splitWith.some((k) => k !== g.key))) && !('role' in vd.trip) && vd.trip.members.every((m) => ['key,name,role', 'key,name,role,sharer'].includes(Object.keys(m).sort().join()) && /^v\d+$/.test(m.key)) && !/"U\d"/.test(JSON.stringify(vd)), JSON.stringify(vd.trip.members));
check('檢視資料：亂猜的代碼拿不到東西', api('view', { token: 'a'.repeat(40) }, '').status === 404 && api('view', { token: { $ne: '' } }, '').status === 404 && api('view', {}, '').status === 404);
check('產生連結需要登入、而且要是旅程成員', api('viewLink', { tripId: vTrip.id }, '').status === 401 && api('viewLink', { tripId: vTrip.id }, 'good:U3').status === 403);
let page = getPage({ view: viewToken });
check('免登入開啟：看得到行程、預算、購物清單', page.title === '京都｜旅程手帖' && page.meta.viewport && ['<h1>京都</h1>', 'Day 1・', '預估花費', '我的購物清單', '檢視頁測試用', '唯讀的線上檢視頁'].every((x) => page.html.includes(x)), page.html.slice(0, 300));
check('線上檢視頁：內容有跳脫、沒有程式碼，地點可以點開地圖', page.html.includes('&lt;b&gt;夜景&lt;/b&gt;') && !/<script/i.test(page.html) && page.html.includes('<base target="_blank">') && page.html.includes('https://www.google.com/maps/search/?api=1&amp;query='));
say('新增 今天 22:00 之後才加的行程');
check('線上檢視頁會跟著行程更新', getPage({ view: viewToken }).html.includes('之後才加的行程'));
check('亂猜的連結看不到東西', getPage({ view: 'a'.repeat(40) }).html.includes('已經失效') && getPage({ view: '../../etc' }).html.includes('已經失效') && !getPage({ view: 'a'.repeat(40) }).html.includes('京都'));
const newUrl = api('viewLink', { tripId: vTrip.id, reset: true }).url;
check('換新連結：舊的立刻失效', newUrl !== res.url && getPage({ view: viewToken }).html.includes('已經失效') && getPage({ view: newUrl.split('?view=')[1] }).html.includes('<h1>京都</h1>')
  && api('view', { token: viewToken }, '').status === 404 && api('view', { token: newUrl.split('?view=')[1] }, '').ok);
r = say('匯出');
check('LINE 匯出也附上線上檢視連結', r.msgs[0].text.includes(newUrl) && r.quick.some((q) => q.action.type === 'uri' && q.action.uri === newUrl), r.msgs[0].text);
say('不買 檢視頁測試用');
for (const title of ['夜景', '之後才加的行程']) { const a = shopTrip().days['2026-10-29'].find((x) => x.title.includes(title)); if (a) postback({ a: 'del', id: a.id }); }

/* ---------- 匯出 PDF ---------- */
say('買 今天 匯出測試用 120');
say('新增 今天 20:00 <b>壞標題</b> @居酒屋 $800');
const pdfs = () => files.filter((f) => f.blob && f.blob.type === 'application/pdf');
r = say('匯出');
let pdf = pdfs().pop();
check('匯出：回覆 PDF 連結、網站連結與純文字行程', r.msgs.length === 2 && r.msgs[0].text.includes(pdf.getUrl()) && r.msgs[0].text.includes('https://liff.line.me/') && r.msgs[1].text.includes('【Day 1')
  && r.quick.some((q) => q.action.type === 'uri' && q.action.uri === pdf.getUrl()), r.text.slice(0, 300));
check('匯出：PDF 設成知道連結的人可檢視，放在匯出資料夾', pdf.sharing === 'ANYONE_WITH_LINK/VIEW' && pdf.folderId === 'folder-旅程手帖匯出' && /^京都_.*\.pdf$/.test(pdf.blob.name), `${pdf.sharing} ${pdf.folderId} ${pdf.blob.name}`);
const html = pdf.blob.content;
check('匯出：內容有每日行程、預算、購物清單、行李', ['<h1>京都</h1>', 'Day 1・', 'Day 2・', '預估花費', '我的購物清單', '匯出測試用', 'NT$120'].every((x) => html.includes(x)), html.slice(0, 400));
check('匯出：內容會跳脫 HTML', html.includes('&lt;b&gt;壞標題&lt;/b&gt;') && !html.includes('<b>壞標題</b>'));
say('買 今天 U2私人的東西', 'U2joiner');
r = say('匯出 京都');
const pdf2 = pdfs().pop();
check('再匯出一次：舊檔丟到垃圾桶、給新連結', pdf2 !== pdf && pdf.trashed === true && pdf2.trashed === false && r.msgs[0].text.includes(pdf2.getUrl()));
check('預設快速按鈕有「匯出」', say('今天').quick.some((q) => q.action.text === '匯出'));
r = say('所有旅程');
const exportBtn = JSON.stringify(r.msgs).match(/\{\\"a\\":\\"export\\",\\"id\\":\\"([\w-]+)\\"\}/);
check('旅程卡片有「匯出 PDF」按鈕，按了會匯出', exportBtn && postback({ a: 'export', id: exportBtn[1] }).text.includes('已匯出'), JSON.stringify(r.msgs).slice(0, 300));
// 產生 PDF 這種慢的事要在放掉鎖之後才做，不能卡住其他人的存檔
lockLog.length = 0;
say('匯出');
check('匯出：PDF 在鎖外面產生', lockLog.includes('pdf') && lockLog.lastIndexOf('unlock') < lockLog.indexOf('pdf'), lockLog.join(','));
flags.lockBusy = true;
res = api('list', {});
r = say('今天');
flags.lockBusy = false;
check('拿不到鎖時回 503，機器人也會回覆請稍後再試', res.status === 503 && res.error.includes('稍後再試') && r.text.includes('稍後再試'), `${JSON.stringify(res)} ${r.text}`);
// 網站上的「匯出 PDF」
res = api('exportPdf', { tripId: shopTrip().id });
const webPdf = pdfs().pop();
check('網站匯出 PDF：回傳連結，檔案設成知道連結的人可檢視', res.ok && res.url === webPdf.getUrl() && webPdf.sharing === 'ANYONE_WITH_LINK/VIEW' && !!res.exportedAt, JSON.stringify(res));
check('網站匯出 PDF：要登入、而且只能匯出自己看得到的旅程', api('exportPdf', { tripId: shopTrip().id }, '').status === 401 && api('exportPdf', { tripId: shopTrip().id }, 'good:U3').status === 404 && api('exportPdf', {}).status === 404);
flags.failPdf = true;
res = api('exportPdf', { tripId: shopTrip().id });
check('網站匯出 PDF 失敗時，錯誤訊息說明卡在哪一步', res.status === 500 && res.error.includes('PDF 產生失敗') && res.error.includes('轉成 PDF失敗：轉檔失敗'), JSON.stringify(res));
r = say('匯出');
flags.failPdf = false;
check('PDF 產生失敗時仍給網站連結與純文字行程', r.msgs[0].text.includes('PDF 產生失敗') && r.msgs[0].text.includes('https://liff.line.me/') && r.msgs[1].text.includes('【Day 1'), r.text.slice(0, 200));
check('別人的旅程不能匯出', postback({ a: 'export', id: exportBtn[1] }, 'U9').text.includes('已經不存在'));
say('刪除 壞標題'); postback({ a: 'del', id: shopTrip().days['2026-10-29'].find((a) => a.title.includes('壞標題')).id });
say('不買 匯出測試用');

/* ---------- 花費幣別、過長的修改內容 ---------- */
r = say('新增 今天 15:00 龍安寺 400円');
check('花費寫日幣就照原幣記，顯示時換算台幣', r.text.includes('💰 NT$82（¥400）') && (() => { const a = api('list', {}).trips[0].days['2026-10-29'].find((x) => x.title === '龍安寺'); return a.cost === 400 && a.costCurrency === 'JPY'; })(), r.text);
r = say('新增 今天 16:00 銀閣寺 $500');
check('只寫 $ 維持旅程幣別', r.text.includes('NT$500') && !r.text.includes('換算'), r.text);
r = say('改 龍安寺 1000日幣');
check('修改花費也照原幣記', r.text.includes('💰 NT$204（¥1,000）') && (() => { const a = api('list', {}).trips[0].days['2026-10-29'].find((x) => x.title === '龍安寺'); return a.cost === 1000 && a.costCurrency === 'JPY'; })(), r.text);
r = say('改 龍安寺 $500');
check('改成沒寫幣別的金額：回到旅程的幣別', r.text.includes('💰 NT$500') && api('list', {}).trips[0].days['2026-10-29'].find((x) => x.title === '龍安寺').costCurrency === '', r.text);
check('預算把每個行程自己的幣別換算成台幣', /交通|景點/.test(say('預算').text));
say('新增 今天 17:00 抹茶店A');
say('新增 今天 18:00 抹茶店B');
const longUrl = `https://www.google.com/maps/place/${'x'.repeat(300)}`;
r = say(`改 抹茶店 ${longUrl}`);
check('多筆結果＋長網址：按鈕資料不超過 300 字', r.quick.length >= 2 && r.quick.filter((q) => q.action.type === 'postback').every((q) => q.action.data.length <= 300 && JSON.parse(q.action.data).k), JSON.stringify(r.quick));
r = postback(JSON.parse(r.quick[0].action.data));
check('按下按鈕後套用長網址', r.text.includes('已更新') && api('list', {}).trips[0].days['2026-10-29'].some((a) => a.mapUrl === longUrl), r.text);
cache.clear();
r = postback({ a: 'edit', id: 'whatever', k: 'gone' });
check('暫存過期時會提示重新輸入', r.text.includes('已經過期'), r.text);

const lastView = api('viewLink', { tripId: trip.id }).url.split('?view=')[1];
check('API deleteTrip', api('deleteTrip', { id: trip.id }).ok && api('list', {}).trips.length === 0);
check('旅程刪掉後，線上檢視連結也失效', getPage({ view: lastView }).html.includes('已經失效') && api('view', { token: lastView }, '').status === 404);

/* ---------- 只寫入有變動的列 ---------- */
const mkTrip = (id, name, start, n) => ({
  id, name, startDate: start, endDate: start,
  days: { [start]: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, time: `${String(8 + (i % 12)).padStart(2, '0')}:00`, title: `${name}${i}` })) },
  packing: [],
});
const titles = (t) => Object.values(t.days).flat().map((a) => a.title).sort().join(',');
const fresh = (user = 'U1') => api('list', {}, `good:${user}`).trips;
const save = (t, user = 'U1') => api('saveTrip', { trip: t, baseUpdatedAt: t.updatedAt || '' }, `good:${user}`);
const actWrites = () => writes.filter((w) => w.sheet === 'Activities');

check('超過工作表列數也能存（大旅程 150 筆）', save(mkTrip('big', '大', '2026-11-01', 150)).ok && save(mkTrip('small', '小', '2026-11-10', 5)).ok);
save(mkTrip('other', '別人', '2026-11-20', 4), 'U3');
let [big, small] = fresh();
const otherBefore = JSON.stringify(sheets.Activities.data.filter((r) => r[1] === 'other'));
check('重新讀取內容正確', titles(big) === titles(mkTrip('big', '大', '2026-11-01', 150)) && small.days['2026-11-10'].length === 5);

writes.length = 0;
small.days['2026-11-10'][2].title = '改過了';
res = save(small);
check('改一筆行程只寫入一列', res.ok && actWrites().length === 1 && actWrites()[0].count === 1 && writes.filter((w) => w.sheet === 'Trips').every((w) => w.count === 1), JSON.stringify(writes));
small = fresh()[1];
check('改過的內容有存進去', small.days['2026-11-10'].some((a) => a.title === '改過了'));

writes.length = 0;
small.packing = [{ id: 'p1', text: '護照', done: true }];
res = save(small);
check('只改行李清單不會動到行程表', res.ok && actWrites().length === 0, JSON.stringify(writes));

writes.length = 0;
small = fresh()[1];
small.days['2026-11-10'].pop();
small.days['2026-11-10'].push({ id: 'small-new', time: '23:00', title: '新增的' });
small.days['2026-11-10'].push({ id: 'small-new2', time: '23:30', title: '再一個' });
res = save(small);
check('新增行程接在最後，不重寫整張表', res.ok && actWrites().reduce((s, w) => s + w.count, 0) <= 2, JSON.stringify(writes));
small = fresh()[1];
check('新增後內容正確', small.days['2026-11-10'].length === 6 && titles(small).includes('新增的') && titles(small).includes('再一個'));

small.days['2026-11-10'] = small.days['2026-11-10'].slice(0, 2);
res = save(small);
[big, small] = fresh();
check('刪除行程後內容正確，其他旅程不受影響', res.ok && small.days['2026-11-10'].length === 2 && big.days['2026-11-01'].length === 150);

// 存檔寫到一半失敗：其他旅程的資料都還在，重新存檔可以補回來
small.days['2026-11-10'] = mkTrip('small', '重來', '2026-11-10', 8).days['2026-11-10'];
flags.failWriteIn = 2;
res = save(small);
flags.failWriteIn = 0;
check('模擬寫入失敗會回報錯誤', res.status === 500, JSON.stringify(res));
check('失敗後其他旅程完整無缺', fresh()[0].days['2026-11-01'].length === 150 && JSON.stringify(sheets.Activities.data.filter((r) => r[1] === 'other')) === otherBefore);
check('失敗後版本號沒變，重新存檔成功', save(small).ok && titles(fresh()[1]) === titles(mkTrip('small', '重來', '2026-11-10', 8)));

// 整表重寫（整理空列）中途失敗也不會變成空表
ctx.__keep = run('__clearCache(), readTable_("Activities")').slice(0, 100);
flags.failWriteIn = 2;
let threw = false;
try { run('writeTable_("Activities", __keep)'); } catch (err) { threw = true; }
flags.failWriteIn = 0;
check('整表重寫失敗時資料還在', threw && rows('Activities').length >= 100);
save(mkTrip('big', '大', '2026-11-01', 150));
save(fresh()[1]);

// 刪掉大旅程後留下的空列會被整理掉
const beforeRows = sheets.Activities.data.length;
check('刪除旅程', api('deleteTrip', { id: 'big' }).ok && fresh().length === 1);
check('空列太多時自動整理', sheets.Activities.data.length < beforeRows - 100 && sheets.Activities.data.slice(1).every((r) => r[0]), `${beforeRows} → ${sheets.Activities.data.length}`);
check('整理後內容正確', titles(fresh()[0]) === titles(mkTrip('small', '重來', '2026-11-10', 8)) && JSON.stringify(sheets.Activities.data.filter((r) => r[1] === 'other')) === otherBefore);
check('別人的旅程仍然讀得到', fresh('U3')[0].days['2026-11-20'].length === 4);

/* ---------- 投資日報（跟投資分析專案共用官方帳號） ---------- */
const pushes = () => sent.filter((s) => s.url.includes('message/push'));
function investPost(key, body) {
  sent.length = 0;
  ctx.__req = { parameter: { src: 'invest', key }, postData: { contents: JSON.stringify(body) } };
  return run('doPost(__req)').s;
}
function investSheet(name, rowsData) {
  ctx.__n = name;
  const sh = run('SpreadsheetApp.openById("x").getSheetByName(__n) || SpreadsheetApp.openById("x").insertSheet(__n)');
  sh.getRange(1, 1, 1, 1).setValues([['header']]);
  if (rowsData.length) sh.getRange(2, 1, rowsData.length, rowsData[0].length).setValues(rowsData);
}

// Flex 被 LINE 拒絕時會改回純文字：用這個取得文字版內容
function sayText(text, user = 'U1') {
  flags.failFlex = true;
  try { return say(text, user); } finally { flags.failFlex = false; }
}
const flexOf = (text, user = 'U1') => { const r = say(text, user); return { type: r.msgs[0] && r.msgs[0].type, json: JSON.stringify(r.msgs[0] || {}), alt: (r.msgs[0] || {}).altText || '', quick: r.quick }; };

check('投資：沒設定金鑰時推播一律拒絕', investPost('', { text: 'x' }) === 'forbidden' && investPost('anything', { text: 'x' }) === 'forbidden');
Object.assign(props, { INVEST_PUSH_KEY: 'pk', INVEST_BIND_CODE: 'Code1234', INVEST_SHEET_ID: 'inv', INVEST_USERS: '' });
check('投資：金鑰錯誤拒絕', investPost('wrong', { text: 'x' }) === 'forbidden' && pushes().length === 0);
check('投資：還沒人綁定時不推', JSON.parse(investPost('pk', { text: '日報' })).ok === false && pushes().length === 0);
check('投資：開放後沒綁定的人也能查（還沒有資料時回提示）', flexOf('選股', 'U7').json.includes('今日選股') && flexOf('投資', 'U7').json.includes('投資選單'));
check('投資：我的ID 回覆自己的 userId', say('我的ID', 'U9').text.includes('U9'));
check('投資：代碼錯誤不能綁定', say('綁定投資 Wrong999').text.includes('不正確') && props.INVEST_USERS === '');
check('投資：代碼正確綁定成功', say('綁定投資 Code1234').text.includes('已綁定') && props.INVEST_USERS === 'U1' && props.INVEST_BIND_CODE === '');
check('投資：代碼用過就失效', say('綁定投資 Code1234', 'U2').text.includes('已經用過') && props.INVEST_USERS === 'U1');

/* 圖文選單：綁定的人換成「旅遊｜投資」雙分頁 */
check('投資選單：沒有人綁定前不建立', !props.INVEST_MENU_VERSION || props.INVEST_USERS !== '');
sent.length = 0;
props.INVEST_MENU_VERSION = '';
props.INVEST_MENU_TRIED_AT = '';
run('__clearCache()');
ctx.__ev = { events: [{ type: 'message', replyToken: 'r', source: { userId: 'U1' }, message: { type: 'text', text: '說明' } }] };
hook();
const tabMenus = menuCreates().map((s) => s.body);
check('分頁選單：自動建立三張分頁選單（旅遊、投資、記帳）', tabMenus.length === 3 && tabMenus.every((m) => m.areas.length === 10) && props.INVEST_MENU_VERSION === '3' && props.INVEST_MENU_IDS.split(',').length === 3, JSON.stringify(tabMenus.map((m) => m && m.areas.length)));
check('分頁選單：每張最上面是「旅遊｜投資｜記帳」分頁切換，三格剛好鋪滿', tabMenus.every((m) => m.areas.slice(0, 3).every((a) => a.action.type === 'richmenuswitch') && m.areas.slice(0, 3).map((a) => a.action.richMenuAliasId).join() === 'invest-tab-travel,invest-tab-invest,invest-tab-ledger' && m.areas[0].bounds.x === 0 && m.areas[1].bounds.x === m.areas[0].bounds.width && m.areas[2].bounds.x + m.areas[2].bounds.width === 2500));
check('分頁選單：旅遊分頁保留原本七個按鈕', tabMenus[0].areas.slice(3).map((a) => a.action.text || a.action.type).join() === '今天,明天,所有旅程,日誌,uri,匯出,說明' && tabMenus[0].areas[3].bounds.y === 250 && tabMenus[0].areas[9].bounds.y + tabMenus[0].areas[9].bounds.height === 1686);
check('分頁選單：投資分頁七個按鈕（上 3 下 4）', tabMenus[1].areas.slice(3).map((a) => a.action.text).join() === '持股,交易紀錄,報酬率,準確率,模型,選股,虛擬貨幣' && tabMenus[1].areas[6].bounds.width === 625 && tabMenus[1].areas.every((a) => a.bounds.x + a.bounds.width <= 2500 && a.bounds.y + a.bounds.height <= 1686));
const ledgerBase = 'https://liff.line.me/2011768794-Lhly8AIw/ledger/';
check('分頁選單：記帳分頁七個按鈕，前五個直接開到記帳網站的頁面', tabMenus[2].areas.slice(3).map((a) => a.action.uri || a.action.text).join() === [ledgerBase, `${ledgerBase}?tab=due`, `${ledgerBase}?tab=plan`, `${ledgerBase}?tab=acc`, `${ledgerBase}?tab=rep`, '記帳桌面', '記帳說明'].join());check('投資選單：開放後設成所有人的預設選單', sent.some((s) => new RegExp(`user/all/richmenu/${props.INVEST_MENU_IDS.split(',')[0]}$`).test(s.url)) && props.INVEST_MENU_SCOPE === 'all');
sent.length = 0;
hook();
check('投資選單：已是最新版就不再重建', menuCreates().length === 0);
sent.length = 0;
ctx.__ev = { events: [{ type: 'postback', replyToken: 'r', source: { userId: 'U1' }, postback: { data: 'invest-menu:invest', params: { newRichMenuAliasId: 'invest-tab-invest', status: 'SUCCESS' } } }] };
hook();
check('投資選單：切換分頁不會回覆訊息', sent.filter((s) => s.url.includes('message/reply')).length === 0);

const pushed = JSON.parse(investPost('pk', { text: '🧪 模擬交易 日報' }));
check('投資：推播只送給綁定的人', pushed.ok && pushed.sent === 1 && pushes().length === 1 && pushes()[0].body.to === 'U1' && pushes()[0].body.messages[0].text === '🧪 模擬交易 日報');
check('投資：空內容不推', JSON.parse(investPost('pk', { text: '  ' })).ok === false && pushes().length === 0);

check('投資：還沒有資料時的回覆', sayText('報酬率').text.includes('還沒有資料') && sayText('持股').text.includes('還沒有資料') && sayText('交易紀錄').text.includes('還沒有任何委託') && sayText('準確率').text.includes('還沒有資料') && sayText('選股').text.includes('還沒有資料') && say('投資').msgs[0].type === 'flex');
check('投資：還沒有資料時卡片也能顯示', ['持股', '交易紀錄', '報酬率', '準確率', '選股', '虛擬貨幣'].every((t) => { const f = flexOf(t); return f.type === 'flex' && !f.json.includes('"text":""'); }));
investSheet('daily_recommendations', [
  ['2026-10-01', '1', '2330', '台積電', '70', '強烈進場訊號', '2400'],
  ['2026-10-02', '2', '0050', '元大台灣50', '55.5', '可觀察', '180.5'],
  ['2026-10-02', '1', '2308', '台達電', '80', '強烈進場訊號', '1885'],
]);
investSheet('market_trend_snapshot', [['2026-10-02', '15', '5', '56.92', '中性']]);
const stockText = sayText('選股').text;
check('投資：選股只列最新一天並依名次排序', stockText.includes('📊 選股 2026-10-02') && stockText.indexOf('2308 台達電') < stockText.indexOf('0050 元大台灣50') && !stockText.includes('台積電'), stockText);
check('投資：選股帶氛圍', stockText.includes('中性（5/15'));
investSheet('daily_crypto_recommendations', [['2026-10-04', '1', 'TRX', '波場幣', '53.4', '可觀察', '10.8599']]);
check('投資：虛擬貨幣', sayText('虛擬貨幣').text.includes('TRX 波場幣') && sayText('幣').text.includes('10.8599'));
investSheet('sim_equity', [
  ['2026-10-04', '合計', '1000000', '0', '1000000', '0', '0', '0', '0', '0'],
  ['2026-10-04', '股票', '500000', '0', '500000', '0', '0', '0', '0', '0'],
  ['2026-10-04', '虛擬貨幣', '500000', '0', '500000', '0', '0', '0', '0', '0'],
  ['2026-10-05', '合計', '204518.05', '808070', '1012588.05', '1.259', '1.259', '2', '-17074', '12588.05'],
  ['2026-10-05', '股票', '104518.05', '611718', '716236.05', '3.25', '3.247', '1', '-17074', '16510.1'],
  ['2026-10-05', '虛擬貨幣', '100000', '196352', '296352', '-0.73', '-0.73', '1', '0', '-3922.05'],
]);
investSheet('sim_positions', [
  ['1', '股票', '2330', '台積電', '2026-10-02', '79.4', '2026-10-05', '2550', '78', '199183.43', '2346', '2805', 'open', '', '', '', '', '', ''],
  ['2', '股票', '2317', '鴻海', '2026-09-01', '70', '2026-09-02', '250', '800', '200285', '230', '275', 'closed', '2026-09-10', '230', '停損', '183211', '-17074', '-8.52'],
  ['3', '虛擬貨幣', 'BTC', '比特幣', '2026-10-04', '70', '2026-10-05', '3000000', '0.06656', '199979.52', '2760000', '3300000', 'open', '', '', '', '', '', ''],
]);
investSheet('sim_orders', [
  ['1', 't', '股票', '2317', '鴻海', 'buy', 'filled', '2026-09-01', '70', '2026-09-02', '250', '800', '200000', '285', 'BUY 訊號', '2'],
  ['2', 't', '股票', '2317', '鴻海', 'sell', 'filled', '2026-09-01', '70', '2026-09-10', '230', '800', '184000', '789', '停損', '2'],
  ['3', 't', '股票', '2330', '台積電', 'buy', 'filled', '2026-10-02', '79.4', '2026-10-05', '2550', '78', '198900', '283.43', 'BUY 訊號', '1'],
  ['4', 't', '股票', '2454', '聯發科', 'buy', 'pending', '2026-10-05', '66.2', '', '', '', '', '', 'BUY 訊號', ''],
  ['5', 't', '股票', '2603', '長榮', 'buy', 'cancelled', '2026-10-02', '60', '2026-10-05', '200', '', '', '', '現金不足，取消', ''],
]);
investSheet('sim_holdings', [
  ['latest', '2026-10-05', '虛擬貨幣', 'BTC', '比特幣', '2026-10-05', '3000000', '0.06656', '199979.52', '2950000', '196352', '-3922.05', '-1.96', '2760000', '3300000', '1'],
  ['latest', '2026-10-05', '股票', '2330', '台積電', '2026-10-05', '2550', '78', '199183.43', '2600', '202800', '2714.17', '1.36', '2346', '2805', '1'],
]);
investSheet('sim_accuracy', [
  ['latest', '2026-10-05', '股票', '訊號數', '', '58', '', ''],
  ['latest', '2026-10-05', '股票', 'BUY', 't5', '12', '66.7', '1.85'],
  ['latest', '2026-10-05', '股票', 'BUY', 't20', '0', '', ''],
  ['latest', '2026-10-05', '股票', 'SKIP', 't5', '20', '40', '-0.5'],
  ['latest', '2026-10-05', '股票', '方向', 't5', '32', '62.5', ''],
  ['latest', '2026-10-05', '虛擬貨幣', '訊號數', '', '84', '', ''],
  ['latest', '2026-10-05', '虛擬貨幣', 'SKIP', 't5', '41', '22', '-3.1'],
]);
investSheet('sim_params', [
  ['2026-09-20', '虛擬貨幣', '{"min_tech_score_for_signal":60,"target_return":0.15,"stop_loss":0.1,"hold_days":20}', '舊的', '{}', '2026-09-20 00:30:00'],
  ['2026-10-05', '虛擬貨幣', '{"min_tech_score_for_signal":70,"target_return":0.2,"stop_loss":0.12,"hold_days":30}', '已經 21 天沒有任何 BUY 訊號 → 改用新參數', '{}', '2026-10-05 00:30:00'],
]);

const investMenu = say('投資');
const inv_menuButtons = JSON.stringify(investMenu.msgs[0].contents);
check('投資：選單是 Flex 卡片，六個按鈕都在', investMenu.msgs[0].type === 'flex' && ['持股', '交易紀錄', '報酬率', '準確率', '模型', '選股', '虛擬貨幣'].every((t) => inv_menuButtons.includes(`"text":"${t}"`)), inv_menuButtons);
check('投資：選單帶目前權益與報酬率', investMenu.text.includes('總權益 1,012,588') && investMenu.text.includes('累計 +1.26%'));
check('投資：每則回覆下方都有投資按鈕', ['持股', '交易紀錄', '報酬率', '準確率', '選股', '虛擬貨幣', '投資'].every((t) => { const q = say(t).quick.map((i) => i.action.text); return q.includes('持股') && q.includes('報酬率') && q.includes('投資'); }));

const inv_hold = sayText('持股').text;
check('投資：持股清單依市值排序、帶每檔收益率', inv_hold.includes('📂 模擬持股 2026-10-05（2 檔）') && inv_hold.indexOf('2330 台積電') < inv_hold.indexOf('BTC 比特幣') && inv_hold.includes('收益率 +1.36%（+2,714）') && inv_hold.includes('收益率 -1.96%（-3,922）'), inv_hold);
check('投資：持股清單有股數、進場價、現價、停損停利', inv_hold.includes('78 股｜進 2,550 → 現 2,600') && inv_hold.includes('0.06656｜進 3,000,000 → 現 2,950,000') && inv_hold.includes('10/5 進場，持有 1 天') && inv_hold.includes('停損 2,346／停利 2,805'), inv_hold);
check('投資：持股清單有合計未實現、待成交與現金', inv_hold.includes('持股市值 808,070') && inv_hold.includes('未實現 -1,208（-0.30%）') && inv_hold.includes('2454 聯發科｜66.2 分') && inv_hold.includes('現金 204,518'), inv_hold);
check('投資：「現股清單」「庫存」是同一個功能', sayText('現股清單').text === inv_hold && sayText('庫存').text === inv_hold);

const inv_trades = sayText('交易紀錄').text;
check('投資：交易紀錄由新到舊', inv_trades.includes('成交 3 筆') && inv_trades.indexOf('10/5 🟢 買進 2330 台積電') < inv_trades.indexOf('9/10 📤 賣出 2317 鴻海') && inv_trades.indexOf('9/10 📤 賣出') < inv_trades.indexOf('9/2 🟢 買進 2317'), inv_trades);
check('投資：賣出帶出場原因與損益', inv_trades.includes('800 股 @ 230｜金額 184,000') && inv_trades.includes('停損｜損益 -17,074（-8.52%）'), inv_trades);
check('投資：交易紀錄列出取消與待成交', inv_trades.includes('取消 1 筆（現金不足）：2603 長榮') && inv_trades.includes('2454 聯發科｜66.2 分'), inv_trades);
check('投資：「模擬交易」顯示交易紀錄', sayText('模擬交易').text === inv_trades);

const inv_ret = sayText('報酬率').text;
check('投資：報酬率', inv_ret.includes('📈 投資報酬率 2026-10-05') && inv_ret.includes('總權益 1,012,588（起始 1,000,000）') && inv_ret.includes('累計報酬率 +1.26%') && inv_ret.includes('當日報酬率 +1.26%') && inv_ret.includes('未實現損益 +12,588'), inv_ret);
check('投資：報酬率帶已出場統計與近幾日', inv_ret.includes('已出場 1 筆｜勝率 0%｜平均 -8.52%') && inv_ret.indexOf('10/5　1,012,588') < inv_ret.indexOf('10/4　1,000,000'), inv_ret);
check('投資：「收益率」「投資報酬率」同一個功能', sayText('收益率').text === inv_ret && sayText('投資報酬率').text === inv_ret);

const inv_accText = sayText('準確率').text;
check('投資：準確率', inv_accText.includes('━━ 股票（58 筆訊號）━━') && inv_accText.includes('【BUY】5 日 66.7%（12 筆，平均 +1.85%）｜20 日 —') && inv_accText.includes('方向準確率 5 日 62.5%（32 筆）') && inv_accText.includes('━━ 虛擬貨幣（84 筆訊號）━━'), inv_accText);
check('投資：準確率樣本不足時提醒', inv_accText.includes('只有 12 筆走完 5 個交易日'));

/* 表格卡片（Flex）：賺錢紅色、賠錢綠色 */
const UP = '#D62F2F', DOWN = '#1E9E4A';
const cell = (json, text) => { const m = json.match(new RegExp(`\\{"type":"text","text":"${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^}]*\\}`)); return m ? m[0] : ''; };
const fHold = flexOf('持股');
check('投資卡片：持股損益表是 Flex、帶按鈕', fHold.type === 'flex' && fHold.alt.includes('持股損益表') && fHold.quick.some((i) => i.action.text === '報酬率'));
check('投資卡片：持股賺錢紅色、賠錢綠色', cell(fHold.json, '+1.36%').includes(UP) && cell(fHold.json, '+2,714').includes(UP) && cell(fHold.json, '-1.96%').includes(DOWN) && cell(fHold.json, '-3,922').includes(DOWN), cell(fHold.json, '+1.36%') + cell(fHold.json, '-1.96%'));
check('投資卡片：持股有表頭、合計與橫條', ['標的', '現價', '損益', '收益率', '持股市值', '未實現損益'].every((h) => fHold.json.includes(`"text":"${h}"`)) && cell(fHold.json, '-1,208（-0.30%）').includes(DOWN) && fHold.json.includes('"width":"100%"') && fHold.json.includes('"width":"69%"'), fHold.json.slice(0, 600));
check('投資卡片：持股依市值排序', fHold.json.indexOf('台積電 2330') < fHold.json.indexOf('比特幣 BTC'));
const fRet = flexOf('報酬率');
check('投資卡片：報酬率大字上色', cell(fRet.json, '+1.26%').includes(UP) && cell(fRet.json, '+1.26%').includes('"size":"xxl"') && fRet.json.includes('"text":"1,012,588"') && fRet.json.includes('"text":"1,000,000"'), cell(fRet.json, '+1.26%'));
check('投資卡片：已實現虧損綠色、未實現獲利紅色', cell(fRet.json, '-17,074').includes(DOWN) && cell(fRet.json, '+12,588').includes(UP));
check('投資卡片：每日損益表由新到舊', fRet.json.includes('每日損益表') && fRet.json.indexOf('"text":"10/5"') < fRet.json.indexOf('"text":"10/4"') && fRet.json.includes('"text":"當日損益"'));
const fTrades = flexOf('交易紀錄');
check('投資卡片：已實現損益表', fTrades.json.includes('已實現損益表') && cell(fTrades.json, '-8.52%').includes(DOWN) && cell(fTrades.json, '停損').includes(DOWN) && fTrades.json.includes('合計 1 筆｜勝率 0%'), fTrades.json.slice(0, 500));
check('投資卡片：成交紀錄買進紅、賣出綠', cell(fTrades.json, '買進').includes(UP) && cell(fTrades.json, '賣出').includes(DOWN) && fTrades.json.includes('待成交：聯發科 2454') && fTrades.json.includes('現金不足取消 1 筆：長榮 2603'));
const fAcc = flexOf('準確率');
check('投資卡片：準確率五成以上紅、以下綠', cell(fAcc.json, '66.7%').includes(UP) && cell(fAcc.json, '40%').includes(DOWN) && cell(fAcc.json, '62.5%').includes(UP) && fAcc.json.includes('"text":"+1.85%（12）"') && fAcc.json.includes('只有 12 筆走完 5 個交易日'), cell(fAcc.json, '66.7%') + cell(fAcc.json, '40%'));
const fStock = flexOf('選股');
check('投資卡片：選股表', fStock.type === 'flex' && fStock.json.indexOf('1. 台達電 2308') < fStock.json.indexOf('2. 元大台灣50 0050') && cell(fStock.json, '強烈進場訊號').includes(UP) && cell(fStock.json, '可觀察').includes('#E08A00') && fStock.json.includes('中性（5/15'));
check('投資卡片：虛擬貨幣表', flexOf('虛擬貨幣').json.includes('1. 波場幣 TRX'));
check('投資卡片：所有文字都不是空字串（LINE 不接受空文字）', [fHold, fRet, fTrades, fAcc, fStock].every((f) => !f.json.includes('"text":""')));

sent.length = 0;
const validated = JSON.parse(investPost('pk', { text: '日報', views: ['returns', 'holdings', 'nope'], validate: true }));
check('投資：validate 只檢查格式、不推播', validated.ok && validated.validated === 3 && sent.some((s) => s.url.includes('message/validate/push')) && pushes().length === 0);
const withCards = JSON.parse(investPost('pk', { text: '🧪 日報', views: ['returns', 'holdings'] }));
const cardMsgs = pushes()[0] ? pushes()[0].body.messages : [];
check('投資：每日推播可以附表格卡片', withCards.ok && withCards.cards === 2 && cardMsgs.length === 3 && cardMsgs[0].type === 'text' && cardMsgs[1].type === 'flex' && cardMsgs[2].altText.includes('持股損益表') && !!cardMsgs[2].quickReply);
flags.failFlex = true;
const degraded = JSON.parse(investPost('pk', { text: '🧪 日報', views: ['returns'] }));
flags.failFlex = false;
check('投資：卡片被 LINE 拒絕時至少把文字送到', degraded.ok && degraded.cards === 0 && pushes().filter((p) => p.body.messages.length === 1 && p.body.messages[0].text === '🧪 日報').length === 1);

cache.clear();
const firstTry = JSON.parse(investPost('pk', { text: '重試測試', rid: 'abcdef0123456789' }));
const firstPushes = pushes().length;
const secondTry = JSON.parse(investPost('pk', { text: '重試測試', rid: 'abcdef0123456789' }));
check('投資：同一個 rid 重試不會推兩次', firstTry.ok && firstPushes === 1 && secondTry.ok && secondTry.duplicate === true && pushes().length === 0);

/* 兩個帳戶分開顯示 */
check('投資：報酬率文字版列出兩個帳戶', inv_ret.includes('【股票】權益 716,236｜累計 +3.25%｜當日 +3.25%') && inv_ret.includes('【虛擬貨幣】權益 296,352｜累計 -0.73%｜當日 -0.73%'), inv_ret);
check('投資卡片：報酬率有帳戶表，股票賺紅、虛擬貨幣賠綠', ['帳戶', '權益', '當日', '累計'].every((h) => fRet.json.includes(`"text":"${h}"`)) && cell(fRet.json, '+3.25%').includes(UP) && cell(fRet.json, '-0.73%').includes(DOWN) && fRet.json.includes('"text":"716,236"') && fRet.json.includes('"text":"合計權益"'), fRet.json.slice(900, 1800));
check('投資：每日損益表只用合計，不會把帳戶列重複算', (fRet.json.match(/"text":"10\/5"/g) || []).length === 1 && (fRet.json.match(/"text":"10\/4"/g) || []).length === 1);
check('投資：持股依帳戶分組並顯示各自的現金', inv_hold.indexOf('【股票帳戶｜權益 716,236｜現金 104,518】') < inv_hold.indexOf('2330 台積電') && inv_hold.indexOf('2330 台積電') < inv_hold.indexOf('【虛擬貨幣帳戶｜權益 296,352｜現金 100,000】') && inv_hold.indexOf('【虛擬貨幣帳戶') < inv_hold.indexOf('BTC 比特幣'), inv_hold);
check('投資卡片：持股有帳戶小標', fHold.json.includes('股票帳戶｜權益 716,236｜現金 104,518') && fHold.json.includes('虛擬貨幣帳戶｜權益 296,352｜現金 100,000'));
check('投資：準確率顯示各帳戶目前的參數', inv_accText.includes('參數：進場技術分 ≥ 60｜停利 +10%｜停損 -8%｜最長 20 天') && inv_accText.includes('預設參數，還沒有優化過') && inv_accText.includes('參數：進場技術分 ≥ 70｜停利 +20%｜停損 -12%｜最長 30 天') && inv_accText.includes('10/5 檢查：已經 21 天沒有任何 BUY 訊號 → 改用新參數'), inv_accText);
check('投資卡片：準確率兩個帳戶各一張表，帶參數', fAcc.json.includes('"text":"股票｜58 筆訊號"') && fAcc.json.includes('"text":"虛擬貨幣｜84 筆訊號"') && fAcc.json.includes('停利 +20%｜停損 -12%｜最長 30 天') && cell(fAcc.json, '22%').includes(DOWN) && (fAcc.json.match(/"text":"照策略"/g) || []).length === 2);

/* 模型參數與調整紀錄 */
const noStatusText = sayText('模型').text;
check('投資：模型參數在沒有狀態資料時仍列出調整紀錄', noStatusText.includes('━━ 調整紀錄（新到舊）━━') && noStatusText.includes('10/5｜虛擬貨幣') && noStatusText.includes('參數：進場技術分 ≥ 60'), noStatusText);
investSheet('sim_status', [
  ['latest', '2026-10-18', '股票', '進場技術分', '≥ 60'],
  ['latest', '2026-10-18', '股票', '停損', '-12%'],
  ['latest', '2026-10-18', '股票', '參數來源', '2026-10-14 調整'],
  ['latest', '2026-10-18', '股票', '風控', '⛔ 暫停新買進'],
  ['latest', '2026-10-18', '虛擬貨幣', '停利', '+20%'],
  ['latest', '2026-10-18', '虛擬貨幣', '風控', '正常'],
  ['latest', '2026-10-18', '全部', '每週檢查', '每週六由 Claude 檢查；要調整會開 PR，合併後才生效'],
]);
const modelText = sayText('模型參數').text;
check('投資：模型參數文字版', modelText.includes('🔧 模型參數 2026-10-18') && modelText.indexOf('━━ 股票 ━━') < modelText.indexOf('風控：⛔ 暫停新買進') && modelText.includes('━━ 虛擬貨幣 ━━\n停利：+20%') && modelText.includes('每週檢查：每週六由 Claude 檢查'), modelText);
check('投資：調整紀錄新到舊、列出改了什麼與原因', modelText.indexOf('10/5｜虛擬貨幣') < modelText.indexOf('9/20｜虛擬貨幣') && modelText.includes('進場技術分 ≥ 60 → ≥ 70｜停利 +15% → +20%｜停損 -10% → -12%｜最長持有 20 天 → 30 天') && modelText.includes('停利 +10% → +15%｜停損 -8% → -10%') && modelText.includes('原因：已經 21 天沒有任何 BUY 訊號 → 改用新參數'), modelText);
const fModel = flexOf('模型');
check('投資卡片：模型參數', fModel.type === 'flex' && fModel.alt.includes('模型參數') && fModel.json.includes('"text":"股票帳戶"') && fModel.json.includes('"text":"虛擬貨幣帳戶"') && cell(fModel.json, '⛔ 暫停新買進').includes(DOWN) && cell(fModel.json, '2026-10-14 調整').includes('#E08A00'), fModel.json.slice(0, 600));
check('投資卡片：調整紀錄', fModel.json.includes('調整紀錄（新到舊）') && fModel.json.includes('"text":"改了 4 項"') && fModel.json.includes('・停利 +15% → +20%') && fModel.json.indexOf('"text":"10/5"') < fModel.json.indexOf('"text":"9/20"') && !fModel.json.includes('"text":""'));
check('投資：「調整紀錄」「風控」也會開模型參數', flexOf('調整紀錄').alt.includes('模型參數') && flexOf('風控').alt.includes('模型參數') && flexOf('準確率').alt.includes('模型準確率'));
check('投資：模型參數按鈕在每則回覆下方', say('報酬率').quick.some((i) => i.action.text === '模型'));

const inv_dailyPush = JSON.parse(investPost('pk', { text: '🧪 模擬交易 2026-10-05' }));
check('投資：每日推播下方帶投資按鈕', inv_dailyPush.ok && pushes()[0].body.messages[0].quickReply.items.some((i) => i.action.text === '持股'));
check('投資：開放後其他好友也看得到全部內容', ['持股', '交易紀錄', '報酬率', '準確率', '選股', '虛擬貨幣'].every((t) => flexOf(t, 'U2').type === 'flex') && flexOf('報酬率', 'U2').json.includes('1,012,588') && flexOf('持股', 'U2').json.includes('台積電 2330'));
sent.length = 0;
const pushOnlyBound = JSON.parse(investPost('pk', { text: '只給綁定的人' }));
check('投資：開放後每日推播仍只給綁定的人', pushOnlyBound.ok && pushOnlyBound.sent === 1 && pushes().length === 1 && pushes()[0].body.to === 'U1');
check('投資：說明裡有投資的用法', say('說明', 'U2').text.includes('【投資】') && say('說明', 'U2').text.includes('不是投資建議'));
props.INVEST_MENU_SCOPE = '';
props.INVEST_MENU_TRIED_AT = '';
sent.length = 0;
run('__clearCache()');
ctx.__ev = { events: [{ type: 'message', replyToken: 'r', source: { userId: 'U2' }, message: { type: 'text', text: '今天' } }] };
hook();
check('投資選單：預設選單被換掉後會自動再套用，不重建選單', menuCreates().length === 0 && sent.some((s) => /user\/all\/richmenu\/menu-/.test(s.url)) && props.INVEST_MENU_SCOPE === 'all');
check('投資：旅遊指令不受影響', say('說明').text.includes('旅程手帖') && say('今天').quick.some((i) => i.action.text === '所有旅程'));

/* ---------- 網站登入憑證（30 天，不用每小時重登 LINE） ---------- */
function apiS(action, payload, session) {
  run('__clearCache()');
  ctx.__req = { parameter: {}, postData: { contents: JSON.stringify({ action, session, ...payload }) } };
  return JSON.parse(run('doPost(__req)').s);
}
const mkSession = (u, iatAgo, expIn) => run(`(() => { const body = Utilities.base64EncodeWebSafe(JSON.stringify({ u: '${u}', iat: Date.now() - ${iatAgo}, exp: Date.now() + ${expIn} })); return body + '.' + sessionSig_(body); })()`);
let sres = api('list', {});
check('登入憑證：用 LINE 登入後發一張 30 天的', sres.ok && sres.session && sres.session.exp - Date.now() > 29 * 86400000 && sres.session.userId === 'U1', JSON.stringify(sres.session));
const sess = sres.session.token;
let sres2 = apiS('list', {}, sess);
check('登入憑證：之後不用 LINE 的 ID token 也能用，也不會每次都換新', sres2.ok && Array.isArray(sres2.trips) && sres2.trips.length === sres.trips.length && !sres2.session);
const [sBody, sSig] = sess.split('.');
const forgedBody = Buffer.from(JSON.stringify({ u: 'U2', iat: Date.now(), exp: Date.now() + 1e9 })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
check('登入憑證：改過內容或簽章就失效', apiS('list', {}, `${forgedBody}.${sSig}`).status === 401 && apiS('list', {}, `${sBody}.AAAA`).status === 401 && apiS('list', {}, 'garbage').status === 401 && apiS('list', {}, `${sBody}`).status === 401);
check('登入憑證：過期的不能用', apiS('list', {}, mkSession('U1', 31 * 86400000, -1000)).status === 401);
check('登入憑證：用超過 7 天會順便換一張新的', !!apiS('list', {}, mkSession('U1', 8 * 86400000, 86400000)).session);
// 憑證和登出的時間精度是毫秒：測試跑太快時兩者會落在同一毫秒，先等時間走過去再比
const tick = () => { const t0 = Date.now(); while (Date.now() <= t0 + 1) { /* 等 2 毫秒 */ } };
tick();
check('登入憑證：登出後舊的全部失效，名字還在', apiS('logout', {}, sess).ok && apiS('list', {}, sess).status === 401 && rows('Users').find((u) => u.userId === 'U1').name === 'Name-U1' && Number(rows('Users').find((u) => u.userId === 'U1').sessionsFrom) > 0);
tick();
const sess3 = api('list', {}).session.token;
check('登入憑證：登出後再用 LINE 登入，新的可以用', apiS('list', {}, sess3).ok);

/* ---------- 分帳與住宿交通 ---------- */
say('說明', 'U7');
say('說明', 'U8');
api('saveTrip', { trip: { id: 'split-trip', name: '分帳測試', startDate: '2026-11-01', endDate: '2026-11-02', currency: 'TWD', days: {}, packing: [] }, baseUpdatedAt: '' }, 'good:U7');
const spCode = api('invite', { tripId: 'split-trip' }, 'good:U7').code;
say(`加入 ${spCode}`, 'U8');
const splitTrip = (u = 'U7') => api('list', {}, `good:${u}`).trips.find((t) => t.id === 'split-trip');
let sp = splitTrip();
check('分帳：每個成員都有固定的代號，兩個人看到的一樣', sp.members.length === 2 && sp.members.every((m) => /^[\w-]{12}$/.test(m.key)) && splitTrip('U8').members.map((m) => m.key).join() === sp.members.map((m) => m.key).join());
const k7 = sp.members.find((m) => m.me).key;
const k8 = sp.members.find((m) => !m.me).key;
sp.days = { '2026-11-01': [
  { id: 'sp-a', time: '18:00', title: '晚餐', cost: 3000, paidBy: k7, splitWith: [] },
  { id: 'sp-b', time: '10:00', title: '門票', cost: 1000, travelCost: 200, travelCostCurrency: 'TWD', paidBy: k8, splitWith: [k8] },
  { id: 'sp-c', time: '20:00', title: '計程車', cost: 600, paidBy: k8, splitWith: [k7, k8, 'bad key!', k7] },
  { id: 'sp-d', time: '21:00', title: '沒填誰付', cost: 500, paidBy: 'x' },
] };
sp.bookings = [
  { id: 'bk1', type: 'flight', title: 'CI154 桃園→關西', date: '2026-11-01', time: '08:30', endTime: '12:10', code: 'ABC123' },
  { id: 'bk2', type: 'stay', title: '京都站前飯店', date: '2026-11-01', endDate: '2026-11-02', time: '15:00', endTime: '11:00', place: '京都車站' },
  { type: 'hack', title: '<b>奇怪的</b>', date: 'bad', endDate: '2026-11-09', time: '25:99' },
  { title: '   ' },
];
check('分帳：存檔成功', api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7').ok);
sp = splitTrip();
const spActs = sp.days['2026-11-01'];
const spAct = (id) => spActs.find((a) => a.id === id);
check('分帳：存得住誰付的、誰分攤，亂填的代號會被拿掉', spAct('sp-a').paidBy === k7 && spAct('sp-a').splitWith.length === 0 && spAct('sp-c').splitWith.join() === [k7, k8].join() && spAct('sp-d').paidBy === '', JSON.stringify(spActs));
check('住宿交通：存得住，類別、日期、時間不對的會修正，沒名稱的不收', sp.bookings.length === 3 && sp.bookings[0].code === 'ABC123' && sp.bookings[1].endDate === '2026-11-02' && sp.bookings[2].type === 'other' && sp.bookings[2].date === '' && sp.bookings[2].endDate === '' && sp.bookings[2].time === '', JSON.stringify(sp.bookings));
// 3000 平分、1200 只算 U8、600 平分 → U7 付 3000 分攤 1800；U8 付 1800 分攤 3000
r = say('結算', 'U7');
check('LINE 結算：算出誰該給誰多少，沒填的另外提醒', r.text.includes('NT$4,800') && r.text.includes('Name-U8 → Name-U7（你） NT$1,200') && r.text.includes('還有 1 筆'), r.text);
check('LINE 結算：旅伴看到的是同一份結果', say('結算', 'U8').text.includes('Name-U8（你） → Name-U7 NT$1,200'));
r = say('訂位', 'U7');
check('LINE 訂位：列出航班與住宿、確認碼', r.text.includes('CI154 桃園→關西') && r.text.includes('確認碼 ABC123') && r.text.includes('11/1（日） – 11/2（一）') && r.text.includes('📍 京都車站'), r.text);
r = say('11/1', 'U7');
check('LINE 查某天：附上當天的航班與入住', r.text.includes('08:30→12:10 CI154') && r.text.includes('入住 京都站前飯店 15:00'), r.text);
check('LINE 查某天：退房日也提醒', say('11/2', 'U7').text.includes('退房 京都站前飯店 11:00'));
ctx.__t = splitTrip();
const spHtml = run('exportHtml_(__t, "2026-11-01 10:00", false)');
check('PDF：有住宿交通與分帳', spHtml.includes('住宿與交通') && spHtml.includes('確認碼 ABC123') && spHtml.includes('&lt;b&gt;奇怪的') && spHtml.includes('Name-U8 付給 Name-U7 NT$1,200'));
const spView = api('view', { token: api('viewLink', { tripId: 'split-trip' }, 'good:U7').url.split('?view=')[1] }, '');
const spViewActs = Object.values(spView.trip.days).flat();
check('檢視頁：分帳換成這頁專用的代號，算得出來但不外流', spView.trip.members.map((m) => m.key).join() === 'v0,v1' && spViewActs.find((a) => a.id === 'sp-b').paidBy === 'v1' && spViewActs.find((a) => a.id === 'sp-c').splitWith.join() === 'v0,v1' && !JSON.stringify(spView).includes(k7));
check('說明有結算與訂位', say('說明', 'U7').text.includes('結算') && say('說明', 'U7').text.includes('訂位'));

/* ---------- 刪掉再按「復原」：照片要救回來 ---------- */
const actPhoto = api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', kind: 'activity' }, 'good:U7').fileId;
sp = splitTrip();
sp.days['2026-11-02'] = [{ id: 'ph-act', title: '有照片的', fileId: actPhoto }];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
sp = splitTrip();
const withPhoto = JSON.parse(JSON.stringify(sp.days['2026-11-02']));
sp.days['2026-11-02'] = [];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
check('復原：刪掉行程時照片先丟到垃圾桶', files.find((f) => f.id === actPhoto).trashed === true);
cache.delete(`up_${actPhoto}`); // 上傳紀錄過期了也要能復原
const otherTrip = { id: 'steal-trip', name: '別的旅程', startDate: '2026-11-01', endDate: '2026-11-01', currency: 'TWD', days: { '2026-11-01': [{ id: 'st-1', title: '偷照片', fileId: actPhoto }] }, packing: [] };
api('saveTrip', { trip: otherTrip, baseUpdatedAt: '' }, 'good:U7');
check('復原：別的旅程不能撿走垃圾桶裡的照片', api('list', {}, 'good:U7').trips.find((t) => t.id === 'steal-trip').days['2026-11-01'][0].fileId === '' && files.find((f) => f.id === actPhoto).trashed === true);
sp = splitTrip();
sp.days['2026-11-02'] = withPhoto;
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
check('復原：同一個旅程存回來，照片從垃圾桶拿出來', splitTrip().days['2026-11-02'][0].fileId === actPhoto && files.find((f) => f.id === actPhoto).trashed === false);
const shopPhoto = api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }, 'good:U7').fileId;
sp = splitTrip();
sp.shopping = [{ id: 'ph-shop', text: '有照片的東西', fileId: shopPhoto }];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
sp = splitTrip();
sp.shopping = [];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
cache.delete(`up_${shopPhoto}`);
sp = splitTrip('U8');
sp.shopping = [{ id: 'steal-shop', text: '偷', fileId: shopPhoto }];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U8');
check('復原：購物照片別人不能撿走', splitTrip('U8').shopping[0].fileId === '' && files.find((f) => f.id === shopPhoto).trashed === true);
sp = splitTrip();
sp.shopping = [{ id: 'ph-shop', text: '有照片的東西', fileId: shopPhoto }];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
check('復原：自己的購物照片救得回來', splitTrip().shopping[0].fileId === shopPhoto && files.find((f) => f.id === shopPhoto).trashed === false);

/* ---------- 2026-11-15：購物數量／幣別／分帳、付款狀態、備忘、地鐵圖、行程座標 ---------- */
// 備註搬到數量
ctx.__n = null;
const qty = (note) => { ctx.__q = note; return run('qtyFromNote_(__q)'); };
check('數量：純數量的備註會搬', qty('2') === 2 && qty('2個') === 2 && qty('x3') === 3 && qty('×3') === 3 && qty('3盒') === 3 && qty(' ３ 包 ') === 3);
check('數量：不是純數量的不搬', qty('紅色 2 個') === 0 && qty('M 號') === 0 && qty('交通安全 ×2') === 0 && qty('') === 0 && qty('0') === 0 && qty('1000') === 0);

// 升級：舊的購物列沒有數量 → 備註搬過去、先備份工作表
{
  const head = H.sheets.Shopping.data[0];
  const ci = (c) => head.indexOf(c);
  const mk = (id, note) => { const r = head.map(() => ''); r[ci('id')] = id; r[ci('tripId')] = 'split-trip'; r[ci('userId')] = 'U7'; r[ci('text')] = id; r[ci('price')] = '500'; r[ci('note')] = note; return r; };
  H.sheets.Shopping.data.push(mk('mig-1', '3盒'), mk('mig-2', '紅色 2 個'));
  delete H.sheets.Shopping_backup_v13;
  props.SCHEMA_VERSION = '12';
  const mine = splitTrip().shopping;
  const m1 = mine.find((x) => x.id === 'mig-1');
  const m2 = mine.find((x) => x.id === 'mig-2');
  check('升級：純數量備註搬到數量、備註清空', m1 && m1.quantity === 3 && m1.note === '' && m1.price === 500 && m1.payment === 'unsure', JSON.stringify(m1));
  check('升級：其他備註保留、數量 1', m2 && m2.quantity === 1 && m2.note === '紅色 2 個', JSON.stringify(m2));
  check('升級：搬之前先備份 Shopping 工作表', !!H.sheets.Shopping_backup_v13 && H.sheets.Shopping_backup_v13.data.some((r) => r[0] === 'mig-1' && r.includes('3盒')) && props.SCHEMA_VERSION === '15');
}

// 購物欄位：付款狀態、數量、幣別、分帳
sp = splitTrip();
sp.shopping = [
  { id: 'sh-1', text: '抹茶粉', price: 1000, quantity: 2, priceCurrency: 'JPY', payment: 'pre', paidBy: k7, splitWith: [k7, k8] },
  { id: 'sh-2', text: '自己的', price: 300, quantity: 1, payment: 'nope', quantity2: 5 },
  { id: 'sh-3', text: '亂填', price: 100, quantity: -4, priceCurrency: 'XXX', paidBy: 'bad key!' },
];
api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
sp = splitTrip();
const sh1 = sp.shopping.find((x) => x.id === 'sh-1');
const sh2 = sp.shopping.find((x) => x.id === 'sh-2');
const sh3 = sp.shopping.find((x) => x.id === 'sh-3');
check('購物：數量、幣別、付款狀態、分帳都存得起來', sh1.quantity === 2 && sh1.priceCurrency === 'JPY' && sh1.payment === 'pre' && sh1.paidBy === k7 && sh1.splitWith.join() === [k7, k8].join(), JSON.stringify(sh1));
check('購物：付款狀態不對就當不確定', sh2.payment === 'unsure');
check('購物：不合法的數量、幣別、付款人會被清掉', sh3.quantity === 1 && sh3.priceCurrency === '' && sh3.paidBy === '', JSON.stringify(sh3));
check('購物：旅伴看得到我的數量與付款狀態', splitTrip('U8').othersShopping[0].items.some((x) => x.id === 'sh-1' && x.quantity === 2 && x.payment === 'pre'));

// 分帳：購物有填誰付的才算，單價 × 數量，旅伴的也算
{
  ctx.__t = splitTrip();
  const base = run('settlement_(__t)');
  ctx.__t.shopping = ctx.__t.shopping.filter((x) => x.id !== 'sh-1');
  const without = run('settlement_(__t)');
  ctx.__s = sh1;
  const amount = run('shopTwd_(__s, "TWD")');
  check('分帳：購物小計＝單價 × 數量（換算台幣）', Math.abs(amount - run('toTWD_(2000, "JPY")')) < 0.01, amount);
  check('分帳：有填誰付的購物算進結算', Math.abs((base.total - without.total) - amount) < 0.01 && base.unassigned === without.unassigned);
  const p8 = (x) => x.rows.find((p) => p.key === k8);
  check('分帳：兩人分攤 → 旅伴應分攤一半', Math.abs((p8(base).share - p8(without).share) - amount / 2) < 0.01);
  ctx.__t = splitTrip('U8');
  check('分帳：旅伴那邊算出來一樣（含我的購物）', Math.abs(run('settlement_(__t)').total - base.total) < 0.01);
}
r = say('購物清單', 'U7');
check('LINE 購物清單：顯示數量', r.text.includes('×2'), r.text);
{
  // 單人旅程：日幣 3,000 指定扣台幣帳戶、台幣 500 自動扣台幣帳戶、日幣記帳 1,700 自動扣日幣帳戶、台幣購物指定扣日幣帳戶
  const solo = () => ({
    startDate: '2026-12-01', endDate: '2026-12-02', currency: 'JPY', budget: 0,
    members: [{ key: 'kOwner000001', name: '我', role: 'owner', me: true }],
    accounts: { kOwner000001: { TWD: 10000, JPY: 40000 } },
    days: { '2026-12-01': [{ id: 'x1', title: '拉麵', category: 'food', cost: 3000, costCurrency: '', account: 'TWD' }, { id: 'x2', title: '機場巴士', category: 'transport', cost: 500, costCurrency: 'TWD' }] },
    shopping: [{ id: 's1', text: '伴手禮', price: 204.4, quantity: 1, priceCurrency: 'TWD', account: 'JPY' }],
    expenses: [{ id: 'e1', title: '晚餐', amount: 1700, currency: '' }],
  });
  ctx.__t = solo();
  let b = run('budgetSummary_(__t)');
  const near2 = (x, y) => Math.abs(x - y) < 0.5;
  const p0 = b.people[0];
  check('帳戶：指定的帳戶優先，沒指定依幣別；金額換成帳戶的幣別', b.people.length === 1 && near2(p0.used.TWD, 3000 * 0.2044 + 500) && near2(p0.used.JPY, 1700 + 1000) && p0.budget.TWD === 10000 && p0.budget.JPY === 40000,
    JSON.stringify(b.people));
  check('帳戶：總預算是所有人帳戶的合計（台幣）', near2(b.budget, 10000 + 40000 * 0.2044), String(b.budget));
  ctx.__t = Object.assign(solo(), { accounts: {}, budget: 30000 });
  check('帳戶：沒有人設定過，舊的總預算算給主人（日幣旅程放日幣帳戶）', run('budgetSummary_(__t)').people[0].budget.JPY === 30000);
  // 共用旅程：每筆照分攤的人拆給每個人，扣各自的帳戶
  ctx.__t = Object.assign(solo(), {
    members: [{ key: 'kOwner000001', name: '我', role: 'owner', me: true }, { key: 'kFriend00001', name: '小明', role: 'editor' }],
    accounts: { kOwner000001: { TWD: 10000, JPY: 40000 }, kFriend00001: { TWD: 0, JPY: 20000 } },
    days: { '2026-12-01': [{ id: 'x1', title: '拉麵', cost: 3000, costCurrency: '' }, { id: 'x2', title: '門票', cost: 1000, costCurrency: '', splitWith: ['kFriend00001'] }] },
    shopping: [], expenses: [{ id: 'e1', title: '計程車', amount: 2000, currency: '', account: 'TWD', splitWith: ['kOwner000001', 'kFriend00001'] }],
  });
  b = run('budgetSummary_(__t)');
  const me = b.people.find((p) => p.me);
  const friend = b.people.find((p) => !p.me);
  check('帳戶（共用旅程）：照分攤的人拆給每個人', near2(me.used.JPY, 1500) && near2(friend.used.JPY, 1500 + 1000) && near2(me.used.TWD, 1000 * 0.2044) && near2(friend.used.TWD, 1000 * 0.2044) && friend.budget.JPY === 20000,
    JSON.stringify(b.people));
  check('帳戶（共用旅程）：總預算是每個人的合計', near2(b.budget, 10000 + 60000 * 0.2044), String(b.budget));
}
check('預算：購物用小計', (() => { ctx.__t = splitTrip(); const b = run('budgetSummary_(__t)'); return b.cats.some(([k, v]) => k === 'shopping' && Math.abs(v - (amount2() )) < 0.01); })());
function amount2() { ctx.__t = splitTrip(); return run('__t.shopping.reduce((s, x) => s + shopTwd_(x, __t.currency), 0)'); }
r = say('買 毛巾', 'U7');
check('LINE 新增購物：預設數量 1、不確定', splitTrip().shopping.some((x) => x.text === '毛巾' && x.quantity === 1 && x.payment === 'unsure'));

// 備忘：整趟通用、修改權限
{
  const add = api('addJournal', { entry: { text: '整趟都要記得帶護照', date: '', tripId: 'split-trip' } }, 'good:U7');
  const j = api('list', {}, 'good:U7').journal.find((x) => x.id === add.entry.id);
  check('備忘：可以不指定日期（整趟通用）', j && j.date === '' && j.tripId === 'split-trip', JSON.stringify(j));
  const noTrip = api('addJournal', { entry: { text: '沒指定旅程', date: '' } }, 'good:U7');
  check('備忘：沒指定旅程時日期空白會改成今天', api('list', {}, 'good:U7').journal.find((x) => x.id === noTrip.entry.id).date === '2026-10-29');
  check('備忘：旅伴看得到', api('list', {}, 'good:U8').journal.some((x) => x.id === add.entry.id && !x.mine));
  check('備忘：旅伴不能改', api('updateJournal', { id: add.entry.id, entry: { text: '亂改' } }, 'good:U8').status === 403);
  const up = api('updateJournal', { id: add.entry.id, entry: { text: '改好的內容', date: '2026-11-01' } }, 'good:U7');
  const j2 = api('list', {}, 'good:U7').journal.find((x) => x.id === add.entry.id);
  check('備忘：作者可以改內容與日期', up.ok && j2.text === '改好的內容' && j2.date === '2026-11-01', JSON.stringify(up));
  check('備忘：再改回整趟通用', api('updateJournal', { id: add.entry.id, entry: { text: '改好的內容', date: '' } }, 'good:U7').ok && api('list', {}, 'good:U7').journal.find((x) => x.id === add.entry.id).date === '');
  check('備忘：空白內容、亂寫日期不行', api('updateJournal', { id: add.entry.id, entry: { text: '  ' } }, 'good:U7').status === 400 && api('updateJournal', { id: add.entry.id, entry: { text: 'a', date: '11/1' } }, 'good:U7').status === 400);
  r = say('備忘 新的寫法', 'U7');
  check('LINE：「備忘 …」會新增', r.text.includes('已記到 10/29（四） 的備忘'), r.text);
  r = say('看備忘', 'U7');
  check('LINE：「看備忘」會列出', r.text.includes('新的寫法') && r.text.includes('備忘'), r.text);
}

// 地鐵圖：成員可新增，上傳者或主人才能刪
{
  const up7 = api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', kind: 'metro' }, 'good:U7').fileId;
  const up8 = api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', kind: 'metro' }, 'good:U8').fileId;
  check('地鐵圖：上傳到地鐵圖資料夾', files.find((f) => f.id === up7).folderId.includes('旅程手帖地鐵圖'));
  sp = splitTrip();
  sp.metroMaps = [{ id: 'm-7', name: '東京地鐵', fileId: up7 }];
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  let sp8 = splitTrip('U8');
  check('地鐵圖：旅伴看得到，標示是誰上傳的', sp8.metroMaps.length === 1 && sp8.metroMaps[0].name === '東京地鐵' && sp8.metroMaps[0].mine === false && sp8.metroMaps[0].byName === 'Name-U7');
  sp8.metroMaps.push({ id: 'm-8', name: '大阪', fileId: up8 });
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  check('地鐵圖：旅伴可以新增', splitTrip().metroMaps.map((m) => m.id).join() === 'm-7,m-8');
  sp8 = splitTrip('U8');
  sp8.metroMaps = sp8.metroMaps.filter((m) => m.id !== 'm-7').map((m) => m);
  sp8.metroMaps.forEach((m) => { if (m.id === 'm-8') m.name = '大阪改名'; });
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  check('地鐵圖：旅伴刪不掉別人上傳的，可以改自己的名稱', splitTrip().metroMaps.some((m) => m.id === 'm-7') && splitTrip().metroMaps.find((m) => m.id === 'm-8').name === '大阪改名' && !files.find((f) => f.id === up7).trashed);
  sp8 = splitTrip('U8');
  sp8.metroMaps.forEach((m) => { if (m.id === 'm-7') m.name = '亂改'; });
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  check('地鐵圖：旅伴不能改別人的名稱', splitTrip().metroMaps.find((m) => m.id === 'm-7').name === '東京地鐵');
  sp = splitTrip();
  sp.metroMaps.push({ id: 'm-x', name: '偷', fileId: shopPhoto });
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  check('地鐵圖：不是自己剛上傳的照片不收', !splitTrip().metroMaps.some((m) => m.id === 'm-x'));
  check('地鐵圖：成員讀得到照片、外人讀不到', !!api('shopPhotos', { fileIds: [up7] }, 'good:U8').photos[up7] && !api('shopPhotos', { fileIds: [up7] }, 'good:U3').photos[up7]);
  sp = splitTrip();
  delete sp.metroMaps;
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  check('地鐵圖：舊版網頁沒送這個欄位，不會被清掉', splitTrip().metroMaps.length === 2);
  say('買 毛巾2', 'U7');
  check('地鐵圖：LINE 存檔不會動到', splitTrip().metroMaps.length === 2);
  sp = splitTrip();
  sp.metroMaps = sp.metroMaps.filter((m) => m.id !== 'm-8');
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  check('地鐵圖：主人可以刪旅伴上傳的，照片丟到垃圾桶', splitTrip().metroMaps.length === 1 && files.find((f) => f.id === up8).trashed === true);
  check('地鐵圖：免登入檢視頁不帶地鐵圖', (() => { const link = api('viewLink', { tripId: 'split-trip' }, 'good:U7').url; const v = api('view', { token: link.split('view=')[1] }); return v.ok && !('metroMaps' in v.trip); })());
}

// 行程座標
{
  sp = splitTrip();
  const d0 = Object.keys(sp.days)[0];
  sp.days[d0][0].location = '東京車站';
  Object.assign(sp.days[d0][0], { lat: 35.681236, lng: 139.767125, geo: 'ok', geoKey: '東京車站|' });
  sp.days[d0].push({ id: 'geo-bad', title: '亂填座標', location: 'x', lat: 999, lng: 1, geo: 'ok', geoKey: 'x|' }, { id: 'geo-none', title: '找不到', location: 'y', geo: 'none', geoKey: 'y|' });
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  const a0 = splitTrip('U8').days[d0];
  check('座標：存得起來，旅伴也拿得到', a0[0].geo === 'ok' && a0[0].lat === 35.681236 && a0[0].geoKey === '東京車站|', JSON.stringify(a0[0]));
  check('座標：不合法的當作沒定位、找不到的記成 none', a0.find((a) => a.id === 'geo-bad').geo === '' && a0.find((a) => a.id === 'geo-bad').lat === '' && a0.find((a) => a.id === 'geo-none').geo === 'none');
}

/* ---------- 審查修正 ---------- */
// 地鐵圖：超過 10 張只捨棄新加的，別人原本的不會被刪
{
  const upM = (u) => api('uploadShopImage', { dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', kind: 'metro' }, `good:${u}`).fileId;
  sp = splitTrip();
  sp.metroMaps = sp.metroMaps.concat(Array.from({ length: 4 }, (_, i) => ({ id: `own7-${i}`, name: `主人${i}`, fileId: upM('U7') })));
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  let sp8 = splitTrip('U8');
  sp8.metroMaps = sp8.metroMaps.concat(Array.from({ length: 5 }, (_, i) => ({ id: `own8-${i}`, name: `旅伴${i}`, fileId: upM('U8') })));
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  const before = splitTrip().metroMaps;
  check('地鐵圖：最多 10 張', before.length === 10, before.length);
  const ownerFiles = before.filter((m) => !m.mine === false).map((m) => m.fileId);
  sp8 = splitTrip('U8');
  const mine8 = sp8.metroMaps.filter((m) => m.mine);
  sp8.metroMaps = mine8.concat(Array.from({ length: 5 }, (_, i) => ({ id: `evil-${i}`, name: '擠掉', fileId: upM('U8') })));
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  const after = splitTrip().metroMaps;
  check('地鐵圖：旅伴用新圖擠名額，主人原本的圖不會被丟掉', after.length === 10 && before.filter((m) => m.mine).every((m) => after.some((x) => x.id === m.id))
    && before.filter((m) => m.mine).every((m) => !files.find((f) => f.id === m.fileId).trashed) && !after.some((m) => m.id.startsWith('evil-')), JSON.stringify(after.map((m) => m.id)));
}
// 舊版網頁存檔（購物沒有新欄位）不會清掉數量、付款狀態、分帳
{
  sp = splitTrip();
  const keep = sp.shopping.find((x) => x.id === 'sh-1');
  sp.shopping = sp.shopping.map((x) => ({ id: x.id, text: x.text, date: x.date, activityId: x.activityId, price: x.price, done: x.id === 'sh-1' ? true : x.done, note: x.note, fileId: x.fileId }));
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  const got = splitTrip().shopping.find((x) => x.id === 'sh-1');
  check('購物：舊版網頁存檔不會重設數量、幣別、付款狀態、分帳', got.done && got.quantity === keep.quantity && got.priceCurrency === keep.priceCurrency && got.payment === keep.payment && got.paidBy === keep.paidBy && got.splitWith.join() === keep.splitWith.join(), JSON.stringify(got));
}
// 線上檢視頁：旅伴有填誰付的購物也帶上（分帳才對得起來），代號換掉
{
  sp8 = splitTrip('U8');
  sp8.shopping = [{ id: 'v8', text: '旅伴付的', price: 600, quantity: 1, payment: 'pre', paidBy: k8, splitWith: [] }, { id: 'v8b', text: '自己的', price: 50 }];
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  const link = api('viewLink', { tripId: 'split-trip' }, 'good:U7').url;
  const v = api('view', { token: link.split('view=')[1] });
  const items = (v.trip.othersShopping || []).flatMap((g) => g.items);
  check('檢視頁：帶上旅伴有填誰付的購物，沒填的不帶', items.some((x) => x.id === 'v8') && !items.some((x) => x.id === 'v8b'));
  // 沒填誰付的、但有分給別人的也要帶（每人花費才算得對）；只分給自己的不帶
  sp8 = splitTrip('U8');
  sp8.shopping = sp8.shopping.concat([{ id: 'v8c', text: '分給大家沒填誰付的', price: 200, quantity: 1, paidBy: '', splitWith: [k7, k8] }, { id: 'v8d', text: '只分給自己', price: 90, quantity: 1, paidBy: '', splitWith: [k8] }]);
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  const v2 = api('view', { token: link.split('view=')[1] });
  const items2 = (v2.trip.othersShopping || []).flatMap((g) => g.items);
  check('檢視頁：沒填誰付的但有分給別人的也帶，只分給自己的不帶', items2.some((x) => x.id === 'v8c') && !items2.some((x) => x.id === 'v8d'));
  check('檢視頁：代號換成這一頁專用的', items.every((x) => /^v\d+$|^gone$/.test(x.paidBy)) && !JSON.stringify(v).includes(k8));
}
// 舊日誌沒有歸屬旅程，不能設成整趟通用
{
  const id = 'old-no-trip';
  H.sheets.Journal.data.push(['old-no-trip', 'U7', '2026-01-01', '10:00', 'text', '很舊的', '', '1', '']);
  check('備忘：沒有歸屬旅程的不能改成整趟通用', (api('updateJournal', { id, entry: { text: 'x', date: '' } }, 'good:U7').error || '').includes('沒有歸屬的旅程'));
}

// LINE「買到 X 金額」：金額是實際付的總額，數量多於 1 時換算成單價
{
  sp = splitTrip();
  sp.shopping.push({ id: 'buy-q3', text: '御守組合', price: 0, quantity: 3, priceCurrency: '', payment: 'unsure', paidBy: '', splitWith: [] });
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  r = say('買到 御守組合 900', 'U7');
  const it = splitTrip().shopping.find((x) => x.id === 'buy-q3');
  check('LINE 買到：數量 3、付 900 → 單價 300，小計 900', it.done && it.price === 300 && it.quantity === 3 && r.text.includes('共 3 個'), `${JSON.stringify(it)} ${r.text}`);
  r = say('買到 毛巾 120', 'U7');
  sp = splitTrip();
  sp.shopping.push({ id: 'buy-r3', text: '和菓子', price: 0, quantity: 3 }, { id: 'buy-jpy', text: '手帕', price: 0, quantity: 2 });
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  r = say('買到 和菓子 1000', 'U7');
  const r3 = splitTrip().shopping.find((x) => x.id === 'buy-r3');
  check('LINE 買到：除不盡時單價保留小數，小計跟付的差不到 0.02', r3.price === 333.33 && Math.abs(r3.price * 3 - 1000) < 0.02 && r.text.includes('333.33'), `${r3.price} ${r.text}`);
  r = say('買到 手帕 1000円', 'U7');
  ctx.__x = run('toTWD_(1000, "JPY")');
  const hj = splitTrip().shopping.find((x) => x.id === 'buy-jpy');
  check('LINE 買到：寫円時先換成旅程幣別再除以數量', Math.abs(hj.price - Math.round((Math.round(ctx.__x * 100) / 100 / 2) * 100) / 100) < 0.011, `${hj.price} ${ctx.__x}`);
  sp = splitTrip();
  sp.shopping.push({ id: 'paid-line', text: '代買的耳機', price: 3000, quantity: 1, paidBy: k7, splitWith: [k7, k8] });
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  r = say('買到 代買的耳機', 'U7');
  check('LINE 買到：打勾只代表付過錢，不會說從分帳移除', r.text.includes('買到了') && !r.text.includes('結清'), r.text);
  r = say('買到 代買的耳機', 'U7');
  check('LINE 買到：原本就買過的不再提醒', !r.text.includes('視為已結清'), r.text);
  check('LINE 買到：數量 1 的照舊', splitTrip().shopping.find((x) => x.text === '毛巾').price === 120 && !r.text.includes('共 1 個'), r.text);
}

/* ---------- 預算依人拆分 ---------- */
{
  sp = splitTrip();
  const d1 = sp.startDate;
  sp.days = { [d1]: [
    { id: 'ms-a', title: '大家的晚餐', cost: 1000, splitWith: [] },
    { id: 'ms-b', title: '只有旅伴', cost: 600, splitWith: [k8] },
  ] };
  sp.shopping = [
    { id: 'ms-fly', text: '機票', price: 13500, quantity: 2, paidBy: k7, splitWith: [k7, k8] },
    { id: 'ms-own', text: '自己的伴手禮', price: 400, quantity: 1 },
  ];
  sp.metroMaps = sp.metroMaps;
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  let sp8 = splitTrip('U8');
  sp8.shopping = [{ id: 'ms-8', text: '旅伴自己的', price: 300, quantity: 1 }];
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  ctx.__t = splitTrip();
  const ms = run('memberShares_(__t)');
  const p7 = ms.rows.find((p) => p.key === k7);
  const p8 = ms.rows.find((p) => p.key === k8);
  // U7：晚餐 500 + 機票 13500 + 自己的 400 = 14400；U8：晚餐 500 + 600 + 機票 13500 + 自己的 300 = 14900
  check('每人花費：機票 ×2 27000 兩人分攤 → 各 13500（加上其他各自的）', Math.abs(p7.total - 14400) < 0.01 && Math.abs(p8.total - 14900) < 0.01, JSON.stringify(ms.rows));
  check('每人花費：每人總計加起來等於全部總計', Math.abs(p7.total + p8.total - ms.total) < 0.01 && Math.abs(ms.total - 29300) < 0.01, ms.total);
  ctx.__t = splitTrip('U8');
  const ms8 = run('memberShares_(__t)');
  check('每人花費：旅伴看到的一樣', Math.abs(ms8.total - 29300) < 0.01 && Math.abs(ms8.rows.find((p) => p.key === k7).total - 14400) < 0.01);
  r = say('預算', 'U7');
  check('LINE 預算：列出每人花費與全部總計，總花費含旅伴的購物', r.text.includes('👥 每人花費') && r.text.includes('NT$14,400') && r.text.includes('NT$14,900') && r.text.includes('全部總計：NT$29,300') && r.text.includes('預估花費：NT$29,300'), r.text);
  const link = api('viewLink', { tripId: 'split-trip' }, 'good:U7').url;
  const v = api('view', { token: link.split('view=')[1] });
  ctx.__t = splitTrip();
  ctx.__t.days['2020-01-01'] = [{ id: 'out', title: '範圍外的舊資料', cost: 99999 }];
  check('LINE 預算：只算旅程日期內的行程', Math.abs(run('budgetSummary_(__t)').spent - 29300) < 0.01);
  check('舊版檢視頁的預算不算旅伴的購物', Math.abs(run('budgetSummary_(__t, false)').spent - 29000) < 0.01, run('budgetSummary_(__t, false)').spent);
  check('檢視頁：標出產生連結的人（每人花費用）', v.trip.members.filter((m) => m.sharer).length === 1);
}

/* ---------- 網站的每人花費（js/split.js）：和後端同一份旅程比對 ---------- */
{
  const vmF = require('vm');
  const fsF = require('fs');
  const pathF = require('path');
  const jsDir = pathF.join(__dirname, '..', '..', 'js');
  const appSrc = fsF.readFileSync(pathF.join(jsDir, 'app.js'), 'utf8');
  // 從 app.js 取出需要的工具函式（整支 app.js 依賴畫面，不能直接載入）
  const pick = (name) => {
    const m = appSrc.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n}\\n`));
    if (!m) throw new Error(`app.js 找不到 ${name}`);
    return m[0];
  };
  const helpers = ['esc', 'parseDate', 'fmtDate', 'dateRange', 'money', 'ntd', 'origMoney', 'toTWD', 'twdOrRaw', 'showMoney', 'fareCurrency', 'costCurrency', 'sumCost', 'allActivities'].map(pick).join('\n');
  // 常數也從 app.js 取，改了才會一起被測到（var 才會掛在 vm 的全域上）
  const consts = ['MAX_DAYS', 'CURRENCIES'].map((name) => {
    const m = appSrc.match(new RegExp(`\nconst ${name} = ([^;]+);`));
    if (!m) throw new Error(`app.js 找不到 ${name}`);
    return `var ${name} = ${m[1]};`;
  }).join('\n');
  const fctx = {
    console, document: { addEventListener() {} }, $: () => null, shopForm: null, state: { trips: [] }, cloudOn: () => false,
    fx: { rates: { JPY: { rate: 0.2, date: 'x', source: 'test' } } }, activityForm: null, currentTrip: () => null,
  };
  vmF.createContext(fctx);
  vmF.runInContext(consts, fctx);
  vmF.runInContext(helpers, fctx);
  for (const f of ['shopping.js', 'split.js']) vmF.runInContext(fsF.readFileSync(pathF.join(jsDir, f), 'utf8'), fctx, { filename: f });
  const ka = 'aaaaaaaaaaaa';
  const kb = 'bbbbbbbbbbbb';
  const kg1 = 'gone1gone1gg';
  const kg2 = 'gone2gone2gg';
  const ft = {
    id: 't', startDate: '2026-12-01', endDate: '2026-12-02', currency: 'TWD',
    members: [{ key: ka, name: 'A', me: true }, { key: kb, name: 'B' }],
    // 日期故意不照順序，確認前後端累加順序不同時結果一樣
    days: {
      '2026-12-02': [{ id: 'x3', cost: 900, travelCost: 100, splitWith: [ka, kb, kg2] }],
      '2026-11-30': [{ id: 'out', cost: 99999 }], // 日期範圍外，不算
      '2026-12-01': [{ id: 'x1', cost: 1000, splitWith: [] }, { id: 'x2', cost: 300, costCurrency: 'JPY', splitWith: [kb, kg1] }],
    },
    shopping: [
      { id: 's1', text: '機票', price: 13500, quantity: 2, paidBy: ka, splitWith: [ka, kb], date: '' },
      { id: 's2', text: '自己的', price: 500, quantity: 1, priceCurrency: 'JPY', date: '2026-12-01' },
      { id: 's3', text: '掛在行程', price: 200, quantity: 3, activityId: 'x3', date: '' },
      // 日期在範圍外、掛在範圍外行程上的購物：兩邊都當成不指定日期算進去
      { id: 's4', text: '範圍外日期', price: 70, quantity: 1, date: '2026-11-30' },
      { id: 's5', text: '掛在範圍外行程', price: 30, quantity: 1, activityId: 'out', date: '' },
    ],
    othersShopping: [{ name: 'B', key: kb, items: [{ id: 'o1', text: 'B 的', price: 333, quantity: 1, date: '2026-12-02' }, { id: 'o2', text: 'B 付', price: 101, quantity: 1, paidBy: kb, splitWith: [], date: '' }] }],
  };
  fctx.__t = ft;
  const dates = ['2026-12-01', '2026-12-02'];
  const fe = vmF.runInContext(`memberShares(__t, ${JSON.stringify(dates)})`, fctx);
  const sumBy = (rows, fn) => rows.reduce((s, p) => s + fn(p), 0);
  const allShop = ft.shopping.concat(ft.othersShopping[0].items);
  const spentF = vmF.runInContext(`sumCost(allActivities(__t), 'TWD')`, fctx)
    + vmF.runInContext(`shopCost(${JSON.stringify(allShop)}, 'TWD')`, fctx);
  check('網站每人花費：每人總計加起來＝全部總計＝預估花費（不含日期範圍外）', Math.abs(sumBy(fe.rows, (p) => p.total) - fe.total) < 0.01 && Math.abs(fe.total - spentF) < 0.01, `${fe.total} ${spentF}`);
  const idx = vmF.runInContext(`shoppingIndex(__t, ${JSON.stringify(dates)}, ${JSON.stringify(allShop)})`, fctx);
  fctx.__idx = idx;
  const dayOk = dates.every((d) => {
    const all = vmF.runInContext(`sumCost(__t.days['${d}'], 'TWD') + shopCost(shoppingOn(__t, __idx, '${d}'), 'TWD')`, fctx);
    return Math.abs(sumBy(fe.rows, (p) => p.days[d] || 0) - all) < 0.01;
  });
  check('網站每人花費：每天每人加起來＝那天的全部', dayOk);
  check('網站每人花費：不指定日期的也拆（機票各 13500，B 付的 101 兩人分，範圍外的 70＋30 算 A 的）', Math.abs(sumBy(fe.rows, (p) => p.loose) - (27000 + 101 + 100)) < 0.01 && Math.abs(fe.rows.find((p) => p.key === kb).loose - (13500 + 50.5)) < 0.01);
  const gone = fe.rows.filter((p) => p.gone);
  check('網站每人花費：退出的兩個人併成一欄「已退出的旅伴」', gone.length === 1 && gone[0].name === '已退出的旅伴' && Math.abs(gone[0].total - (60 / 2 + 1000 / 3)) < 0.01, JSON.stringify(gone));
  check('網站每人花費：佔比加起來是 100%', fe.pcts.reduce((s, v) => s + v, 0) === 100 && fe.pcts.length === fe.rows.length, JSON.stringify(fe.pcts));
  // 後端用同一份旅程（匯率設成一樣）算，結果要一樣
  ctx.__ft = JSON.parse(JSON.stringify(ft));
  ctx.__fx = 0.2;
  run('var __origToTWD = toTWD_; toTWD_ = (n, c) => (!c || c === "TWD" ? Number(n) || 0 : c === "JPY" ? (Number(n) || 0) * __fx : null)');
  let be;
  try {
    be = run('memberShares_(__ft)');
  } finally {
    run('toTWD_ = __origToTWD'); // 一定要還原，免得影響後面的測試
  }
  const same = fe.rows.length === be.rows.length && fe.rows.every((p) => { const q = be.rows.find((x) => x.key === p.key); return q && Math.abs(q.total - p.total) < 0.01; }) && Math.abs(be.total - fe.total) < 0.01;
  check('網站與後端的每人花費一樣（含退出合併、外幣、掛在行程的購物）', same && be.pcts.join() === fe.pcts.join(), `${JSON.stringify(fe.rows.map((p) => [p.key, p.total]))} ／ ${JSON.stringify(be.rows.map((p) => [p.key, p.total]))}`);
  // 使用者回報：兩個人都勾分攤、沒填誰付的 → 應該各一半（原本全算在清單主人身上）
  const ft2 = { id: 't2', startDate: '2026-12-01', endDate: '2026-12-01', currency: 'TWD', members: ft.members, days: {},
    shopping: [{ id: 'both', text: '機票', price: 13500, quantity: 2, paidBy: '', splitWith: [ka, kb], date: '' }, { id: 'mine', text: '自己的', price: 100, quantity: 1, splitWith: [ka] }],
    othersShopping: [] };
  fctx.__t2 = ft2;
  const fe2 = vmF.runInContext(`memberShares(__t2, ['2026-12-01'])`, fctx);
  ctx.__t2 = JSON.parse(JSON.stringify(ft2));
  const be2 = run('memberShares_(__t2)');
  const half = (rows, k) => rows.find((p) => p.key === k).total;
  const near = (a, b) => Math.abs(a - b) < 0.01;
  check('每人花費：兩人都勾分攤、沒填誰付的 → 各一半（網站與後端）', near(half(fe2.rows, ka), 13600) && near(half(fe2.rows, kb), 13500) && near(half(be2.rows, ka), 13600) && near(half(be2.rows, kb), 13500), JSON.stringify(fe2.rows.map((p) => [p.name, p.total])));
  // 卡片提醒和分帳的「沒填誰付的」同條件：只分給別人（代買）也要提醒，只有自己不提醒
  fctx.$ = () => null;
  fctx.__s1 = { paidBy: '', splitWith: [kb] };
  fctx.__s2 = { paidBy: '', splitWith: [ka] };
  check('購物卡片：只分給別人、沒填誰付的會提醒；只有自己不提醒', vmF.runInContext('shopPayerChip(__t2, __s1)', fctx).includes('還沒填誰付的') && vmF.runInContext('shopPayerChip(__t2, __s2)', fctx) === '');
  fctx.__s3 = { paidBy: '', splitWith: [ka] };
  fctx.__s4 = { paidBy: '', splitWith: [ka, kb], done: true };
  check('購物卡片：已買（付過）但分給別人、沒填誰付的，照樣提醒', vmF.runInContext('shopPayerChip(__t2, __s4)', fctx).includes('還沒填誰付的'));
  check('購物卡片：旅伴清單用旅伴當主人判斷（他只分給我＝要提醒）', vmF.runInContext(`shopPayerChip(__t2, __s3, '${kb}')`, fctx).includes('還沒填誰付的'));
  const st2f = vmF.runInContext('settlement(__t2)', fctx);
  const st2b = run('settlement_(__t2)');
  check('分帳：有分給別人卻沒填誰付的 → 列為沒填，不算轉帳；只有自己的不提醒', st2f.unassigned === 1 && st2f.total === 0 && st2b.unassigned === 1 && st2b.total === 0);
  // 已勾「已買」的購物：已經付款結清，不列入分帳（也不提醒沒填誰付的），每人花費照算
  const ft3 = JSON.parse(JSON.stringify(ft2));
  ft3.shopping = [
    { id: 'paid', text: '已買的', price: 1000, quantity: 1, paidBy: ka, splitWith: [ka, kb], done: true },
    { id: 'paid2', text: '已買沒填誰付', price: 500, quantity: 1, paidBy: '', splitWith: [ka, kb], done: true },
    { id: 'open', text: '還沒買', price: 400, quantity: 1, paidBy: ka, splitWith: [ka, kb], done: false },
  ];
  fctx.__t3 = ft3;
  ctx.__t3 = JSON.parse(JSON.stringify(ft3));
  const st3f = vmF.runInContext('settlement(__t3)', fctx);
  const st3b = run('settlement_(__t3)');
  check('分帳：購物打勾（已買）只代表付過錢，照樣算進分帳（網站與後端）', near(st3f.total, 1400) && st3f.unassigned === 1 && near(st3b.total, 1400) && st3b.unassigned === 1 && st3f.settled === 0 && st3b.settled === 0, `${st3f.total}/${st3b.total} ${st3f.unassigned}/${st3b.unassigned}`);
  // 記帳的「已結清」才是分完帳：全部結清時說明，不列入
  ctx.__t3x = Object.assign(JSON.parse(JSON.stringify(ft3)), { name: '測試', shopping: [], expenses: [{ id: 'ex1', title: '晚餐', amount: 500, paidBy: ka, splitWith: [], settled: true }] });
  const txt3 = run('settleText_(__t3x)');
  check('LINE 結算：記帳全部結清時說明，並註明結清的不列入', txt3.includes('已結清的記帳 1 筆') && txt3.includes('「已結清」的不列入'), txt3);
  check('每人花費：已買的照算（1900 兩人各 950）', near(vmF.runInContext(`memberShares(__t3, ['2026-12-01'])`, fctx).total, 1900) && near(run('memberShares_(__t3)').rows.find((p) => p.key === kb).total, 950));
  ctx.__vals = [1, 1, 1];
  check('佔比：三人平分也是 100%（34/33/33）', run('sharePcts_(__vals, 3)').join() === '34,33,33');
}

/* ---------- 記帳（LINE「晚餐 1700 我付」）、個人行李、Google 定位 ---------- */
{
  // split-trip：U7（主人）、U8（旅伴），2026-11-01～；flags.today = 2026-10-29（旅程開始前）
  const exTrip = () => splitTrip();
  const before = (exTrip().expenses || []).length;
  r = say('晚餐 1700 我付', 'U7');
  let ex = exTrip().expenses;
  const e1 = ex[ex.length - 1];
  check('LINE 記帳：「晚餐 1700 我付」記一筆（不在旅程期間＝不指定日期、大家平分、待分帳）', ex.length === before + 1 && e1.title === '晚餐' && e1.amount === 1700 && e1.paidBy === k7 && !e1.splitWith.length && !e1.settled && e1.date === '' && r.text.includes('已記帳') && r.text.includes('待分帳'), `${JSON.stringify(e1)} ${r.text}`);
  const tripStart = exTrip().startDate;
  const md = `${+tripStart.slice(5, 7)}/${+tripStart.slice(8)}`;
  r = say(`${md} 計程車 2300円 Name-U8付`, 'U7');
  ex = exTrip().expenses;
  const e2 = ex[ex.length - 1];
  check('LINE 記帳：日期、日幣、用名字指定誰付的', e2.date === tripStart && e2.currency === 'JPY' && e2.amount === 2300 && e2.paidBy === k8, JSON.stringify(e2));
  r = say(`${md} 門票 1,000 我付 我和Name-U7`, 'U8');
  ex = exTrip().expenses;
  const e3 = ex[ex.length - 1];
  check('LINE 記帳：千分位、旅伴傳的「我付」是旅伴、指定全部的人＝大家平分', e3.amount === 1000 && e3.paidBy === k8 && !e3.splitWith.length, JSON.stringify(e3));
  r = say('咖啡 300 小美付', 'U7');
  check('LINE 記帳：找不到付款人時不記、列出成員', r.text.includes('找不到「小美」') && r.text.includes('Name-U8') && exTrip().expenses.length === ex.length, r.text);
  const nBefore = exTrip().expenses.length;
  say('修改 晚餐 1800 我付', 'U7');
  say('買 抹茶 500 我付', 'U7');
  check('LINE 記帳：修改、買等指令不會被當成記帳', exTrip().expenses.length === nBefore);
  // 審查補測：「元」是台幣、日期黏著項目、名字有歧義、其他指令不誤判
  r = say(`${md}午餐 850元 我付`, 'U7');
  ex = exTrip().expenses;
  const e4 = ex[ex.length - 1];
  check('LINE 記帳：日期黏著項目名稱也認得、台幣旅程的「元」就是旅程幣別', e4.title === '午餐' && ['', 'TWD'].includes(e4.currency) && e4.date === tripStart && r.text.includes('Name-U7（你）付'), `${JSON.stringify(e4)} ${r.text}`);
  const nB = exTrip().expenses.length;
  r = say('果汁 120 Name付', 'U7');
  check('LINE 記帳：名字對到好幾位成員時請寫完整，不記', r.text.includes('好幾位') && exTrip().expenses.length === nB, r.text);
  say('導航 清水寺', 'U7');
  say('想去 晴空塔', 'U7');
  check('LINE 記帳：導航、想去不會被當成記帳', exTrip().expenses.length === nB);
  // 使用者回報：手機打字沒空格就認不出來
  const nS = exTrip().expenses.length;
  r = say('宵夜1200我付', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：沒有空格「宵夜1200我付」也認得', ex.length === nS + 1 && ex[ex.length - 1].title === '宵夜' && ex[ex.length - 1].amount === 1200, r.text);
  r = say('7-11 咖啡 120 我付', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：項目名稱有數字（7-11 咖啡）也認得', ex[ex.length - 1].title === '7-11 咖啡' && ex[ex.length - 1].amount === 120, JSON.stringify(ex[ex.length - 1]));
  r = say('我付了1200', 'U7');
  check('LINE 記帳：像記帳但順序不對時教寫法，不丟給一般查詢', r.text.includes('誰付」寫'), r.text);
  // 使用者回報：「旅平險不便險 904 霜」（沒寫付）、想寫幣別「晚餐 1700 台幣 霜付」
  let nX = exTrip().expenses.length;
  r = say('旅平險不便險 904 Name-U7', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：「付」可以省略（名字是成員）', ex.length === nX + 1 && ex[ex.length - 1].title === '旅平險不便險' && ex[ex.length - 1].amount === 904 && ex[ex.length - 1].paidBy === k7, r.text);
  r = say('晚餐 1700 台幣 Name-U8付', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：可以寫幣別「台幣」', ex[ex.length - 1].title === '晚餐' && ex[ex.length - 1].amount === 1700 && ['', 'TWD'].includes(ex[ex.length - 1].currency) && ex[ex.length - 1].paidBy === k8, JSON.stringify(ex[ex.length - 1]));
  r = say('門票 30 美金 我付', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：美金記成 USD', ex[ex.length - 1].currency === 'USD' && ex[ex.length - 1].amount === 30, JSON.stringify(ex[ex.length - 1]));
  r = say('伴手禮 2300日幣 我', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：沒空格的日幣、省略付', ex[ex.length - 1].title === '伴手禮' && ex[ex.length - 1].currency === 'JPY' && ex[ex.length - 1].amount === 2300, JSON.stringify(ex[ex.length - 1]));
  r = say('保險 500 U8', 'U7');
  ex = exTrip().expenses;
  check('LINE 記帳：省略付時名字寫一部分也認得（只對到一個人）', ex[ex.length - 1].title === '保險' && ex[ex.length - 1].paidBy === k8, JSON.stringify(ex[ex.length - 1]) + r.text);
  // 要不要分帳：打字寫「不分帳」，或記完點按鈕改
  r = say('旅平險 904 Name-U7 不分帳', 'U7');
  ex = exTrip().expenses;
  const eSelf = ex[ex.length - 1];
  check('LINE 記帳：最後寫「不分帳」＝只有付款人自己', eSelf.title === '旅平險' && eSelf.splitWith.length === 1 && eSelf.splitWith[0] === k7 && r.text.includes('不分帳'), JSON.stringify(eSelf) + r.text);
  const btns = r.quick.map((q) => q.action.label);
  check('LINE 記帳：記完有「大家分帳／不分帳」按鈕', btns.includes('👥 大家分帳') && btns.includes('🙋 不分帳'), btns.join());
  ctx.__t = exTrip();
  const stSelfBefore = run('settlement_(__t)').total;
  r = postback(JSON.parse(r.quick.find((q) => q.action.label === '👥 大家分帳').action.data), 'U7');
  check('LINE 記帳：點「大家分帳」改成大家平分，算進結算', exTrip().expenses.find((x) => x.id === eSelf.id).splitWith.length === 0 && r.text.includes('大家分帳') && (() => { ctx.__t = exTrip(); return Math.abs(run('settlement_(__t)').total - stSelfBefore - 904) < 0.01; })(), r.text);
  r = postback({ a: 'exps', t: 'split-trip', id: eSelf.id, m: 'self' }, 'U8');
  check('LINE 記帳：旅伴也能點「不分帳」改回來', exTrip().expenses.find((x) => x.id === eSelf.id).splitWith.join() === k7 && r.text.includes('不分帳'), r.text);
  r = say('分帳', 'U7');
  check('LINE：單獨傳「分帳」照常是結算，不會被當成記帳', r.text.includes('分帳') && !r.text.includes('已記帳'), r.text);
  nX = exTrip().expenses.length;
  r = say('清水寺 10 點', 'U7');
  check('LINE 記帳：沒寫付、名字也不是成員就不當記帳（照常查詢，附上記帳寫法）', exTrip().expenses.length === nX && r.text.includes('誰付」寫'), r.text);
  r = say('記帳', 'U7');
  check('LINE「記帳」列出這趟的帳', r.text.includes('🧾') && r.text.includes('晚餐') && r.text.includes('計程車'), r.text);

  // 分帳：待分帳的算、結清的不算；每人花費都算
  ctx.__t = exTrip();
  const st = run('settlement_(__t)');
  ctx.__t.expenses = ctx.__t.expenses.map((x) => Object.assign({}, x, { settled: x.id === e1.id }));
  const st2 = run('settlement_(__t)');
  check('分帳：結清的記帳不列入，待分帳的照算', Math.abs((st.total - st2.total) - 1700) < 0.01 && st2.settled >= 1, `${st.total} ${st2.total}`);
  const ms = run('memberShares_(__t)');
  ctx.__t2 = exTrip();
  check('每人花費：記帳照算（結清的也算）', Math.abs(run('memberShares_(__t)').total - run('memberShares_(__t2)').total) < 0.01);
  check('預算：記帳算成「記帳」分類', run('budgetSummary_(__t2)').cats.some(([k, v]) => k === 'expense' && v > 1700));

  // 網站存檔：保留記帳、舊版網頁沒送不會清掉、LINE 存檔不會清掉
  sp = exTrip();
  sp.expenses = sp.expenses.map((x) => (x.id === e2.id ? Object.assign({}, x, { settled: true, title: '改名的計程車' }) : x));
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U8');
  check('記帳：旅伴也可以修改、結清', exTrip().expenses.some((x) => x.id === e2.id && x.settled && x.title === '改名的計程車'));
  const n1 = exTrip().expenses.length;
  sp = exTrip();
  delete sp.expenses;
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  say('買 毛巾3', 'U7');
  check('記帳：舊版網頁沒送、LINE 存檔都不會清掉', exTrip().expenses.length === n1);
  const v = api('view', { token: api('viewLink', { tripId: 'split-trip' }, 'good:U7').url.split('view=')[1] });
  check('記帳：線上檢視頁換掉成員代號', v.ok && v.trip.expenses.length === n1 && v.trip.expenses.every((x) => !x.paidBy || /^v\d+$|^gone$/.test(x.paidBy)) && !JSON.stringify(v.trip.expenses).includes(k7));
  check('說明有記帳', say('說明', 'U7').text.includes('【記帳】'));
  const ledgerUrl = 'https://liff.line.me/2011768794-Lhly8AIw/ledger/';
  check('記帳系統：回覆開啟按鈕，連到 LIFF 的 ledger/', say('記帳系統', 'U7').quick.some((i) => i.action.type === 'uri' && i.action.uri === ledgerUrl));
  check('記帳系統：「個人記帳」也可以', say('個人記帳', 'U7').quick.some((i) => i.action.uri === ledgerUrl));
  check('記帳系統：快速按鈕有記帳系統', say('今天', 'U7').quick.some((i) => i.action.uri === ledgerUrl));
  check('記帳系統：「記帳」仍是旅程的帳', !say('記帳', 'U7').quick.slice(0, 1).some((i) => i.action.uri === ledgerUrl) && say('記帳', 'U7').text !== say('記帳系統', 'U7').text);
  check('說明有記帳系統', say('說明', 'U7').text.includes('記帳系統'));
  check('記帳系統：「記帳說明」有用法，附開啟與加到桌面按鈕', say('記帳說明', 'U7').text.includes('記帳桌面') && say('記帳說明', 'U7').quick.some((i) => i.action.uri === ledgerUrl) && say('記帳說明', 'U7').quick.some((i) => i.action.text === '記帳桌面'));
  const desk = say('記帳桌面', 'U7');
  check('記帳系統：「記帳桌面」教加到主畫面，按鈕用外部瀏覽器開啟', desk.text.includes('加入主畫面') && desk.quick.some((i) => i.action.uri === 'https://froststin.github.io/travel/ledger/?openExternalBrowser=1'));

  // 個人行李：各自一份，旅伴看得到、改不到
  sp = exTrip();
  sp.packing = [{ id: 'pk-s', text: '轉接頭', done: false }];
  sp.myPacking = [{ id: 'pk-7', text: 'U7 的相機', done: true }];
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  let sp8 = splitTrip('U8');
  check('行李：共用的大家都看得到；自己的在 myPacking，旅伴的在 othersPacking', sp8.packing.some((p) => p.id === 'pk-s') && !sp8.myPacking.length && sp8.othersPacking.some((g) => g.items.some((p) => p.id === 'pk-7' && p.done)));
  sp8.myPacking = [{ id: 'pk-8', text: 'U8 的雨傘' }];
  api('saveTrip', { trip: sp8, baseUpdatedAt: sp8.updatedAt }, 'good:U8');
  check('行李：存檔只換自己的，旅伴的不動', exTrip().myPacking.map((p) => p.id).join() === 'pk-7' && splitTrip('U8').myPacking.map((p) => p.id).join() === 'pk-8');
  sp = exTrip();
  delete sp.myPacking;
  api('saveTrip', { trip: sp, baseUpdatedAt: sp.updatedAt }, 'good:U7');
  check('行李：舊版網頁沒送 myPacking 不會清掉', exTrip().myPacking.length === 1);
  const vv = api('view', { token: api('viewLink', { tripId: 'split-trip' }, 'good:U7').url.split('view=')[1] });
  check('行李：線上檢視頁不公開個人行李', vv.ok && !('myPacking' in vv.trip) && !('othersPacking' in vv.trip));
  r = say('行李', 'U7');
  check('LINE「行李」列出共用＋自己的', r.text.includes('轉接頭') && !r.text.includes('U8 的雨傘'), r.text);

  // Google 定位
  flags.geocode = (q, bounds) => (q === '找得到的店'
    ? { status: 'OK', results: [{ formatted_address: '日本東京都某某區', geometry: { location: { lat: 35.7, lng: 139.8 } }, address_components: [{ long_name: '台東區', types: ['sublocality_level_1'] }], _b: bounds }] }
    : { status: 'ZERO_RESULTS', results: [] });
  flags.geocodeCalls = 0;
  const g1 = api('geocode', { q: '找得到的店', center: { lat: 35.68, lng: 139.76 } });
  check('Google 定位：查得到回傳座標與區', g1.ok && g1.hit && g1.hit.lat === 35.7 && g1.hit.area === '台東區', JSON.stringify(g1));
  check('Google 定位：查不到回傳空的', api('geocode', { q: '不存在的地方' }).hit === null);
  const calls = flags.geocodeCalls;
  api('geocode', { q: '找得到的店', center: { lat: 35.68, lng: 139.76 } });
  check('Google 定位：同樣的查詢用快取', flags.geocodeCalls === calls);
  flags.geocodeThrow = true;
  check('Google 定位：額度用完時回傳空的、不出錯', api('geocode', { q: '另一家店' }).ok && api('geocode', { q: '另一家店' }).hit === null);
  flags.geocodeThrow = false;
  check('Google 定位：要登入', api('geocode', { q: '找得到的店' }, 'bad').status === 401);
  // 使用者回報：還是有地點找不到 → 試「名稱 目的地」、拿掉分店名、太遠的不採用、回傳原因
  const asked = [];
  flags.geocode = (q) => {
    asked.push(q);
    if (q === '一蘭 日本東京') return { status: 'OK', results: [{ formatted_address: '東京都新宿區', geometry: { location: { lat: 35.69, lng: 139.70 } } }] };
    if (q === '同名寺') return { status: 'OK', results: [{ formatted_address: '大阪', geometry: { location: { lat: 34.69, lng: 135.50 } } }] };
    return { status: 'ZERO_RESULTS', results: [] };
  };
  const tokyo = { lat: 35.68, lng: 139.76 };
  const gA = api('geocode', { q: '一蘭 新宿中央東口店', center: tokyo, dest: '日本東京' });
  check('Google 定位：原文查不到時試「名稱 目的地」、拿掉分店名', gA.hit && gA.hit.lat === 35.69 && asked.includes('一蘭 新宿中央東口店 日本東京') && asked.includes('一蘭 日本東京'), JSON.stringify(asked));
  const gB = api('geocode', { q: '同名寺', center: tokyo, dest: '' });
  check('Google 定位：離目的地超過 300 公里的不採用，回傳原因', gB.hit === null && gB.reason === 'none', JSON.stringify(gB));
  flags.geocodeThrow = true;
  check('Google 定位：額度用完回傳 quota', api('geocode', { q: '新的地方', center: tokyo }).reason === 'quota');
  flags.geocodeThrow = false;
  flags.geocode = (q, bounds) => ({ status: 'OK', results: [{ formatted_address: 'x', geometry: { location: { lat: 1, lng: 2 } }, _b: bounds }] });
  let seenBounds = 'unset';
  const orig = flags.geocode;
  flags.geocode = (q, bounds) => { seenBounds = bounds; return orig(q, bounds); };
  api('geocode', { q: '中心是空的', center: { lat: null, lng: null } });
  check('Google 定位：中心點是空的就不限定範圍（不會落在 0,0）', seenBounds === null, JSON.stringify(seenBounds));
  flags.geocode = null;
}

/* ---------- 單人旅程記帳：只有自己分攤，旅伴之後加入也不會被拿去平分 ---------- */
{
  api('saveTrip', { trip: { id: 'solo-trip', name: '一個人的旅行', startDate: '2026-10-28', endDate: '2026-10-30', currency: 'JPY', days: {}, packing: [] }, baseUpdatedAt: '' }, 'good:U9');
  r = say('拉麵 1200 我付', 'U9');
  const solo = api('list', {}, 'good:U9').trips.find((t) => t.id === 'solo-trip');
  const se = solo.expenses[0];
  r = say('咖啡 500元 我付', 'U9');
  const se2 = api('list', {}, 'good:U9').trips.find((t) => t.id === 'solo-trip').expenses[1];
  check('LINE 記帳：日幣旅程寫「元」記成台幣', se2 && se2.currency === 'TWD' && se2.amount === 500, JSON.stringify(se2));
  check('單人旅程記帳：日幣旅程沒寫單位＝日幣、只有自己分攤', se && se.currency === '' && se.amount === 1200 && se.splitWith.length === 1 && se.splitWith[0] === se.paidBy && r.text.includes('已記帳'), JSON.stringify(se) + r.text);
}

/* ---------- Google 地圖連結（短網址）→ 座標：有連結以連結為準 ---------- */
{
  flags.mapRedirects = {
    'https://maps.app.goo.gl/TSA123': 'https://www.google.com/maps/place/%E8%87%BA%E5%8C%97%E6%9D%BE%E5%B1%B1%E6%A9%9F%E5%A0%B4/@25.0697,121.5519,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d25.0677!4d121.5524',
    'https://maps.app.goo.gl/TWOHOP': 'https://maps.app.goo.gl/TWOHOP2',
    'https://maps.app.goo.gl/TWOHOP2': 'https://www.google.com/maps?q=35.5494,139.7798',
  };
  flags.mapPage = {};
  const r1 = api('resolveMapUrl', { url: 'https://maps.app.goo.gl/TSA123' });
  check('地圖連結：短網址展開後用地點本身的座標（!3d!4d）', r1.ok && r1.hit && r1.hit.lat === 25.0677 && r1.hit.lng === 121.5524, JSON.stringify(r1));
  const r2 = api('resolveMapUrl', { url: 'https://maps.app.goo.gl/TWOHOP' });
  check('地圖連結：多次轉址也跟得到', r2.hit && r2.hit.lat === 35.5494, JSON.stringify(r2));
  const before = flags.mapFetches;
  api('resolveMapUrl', { url: 'https://maps.app.goo.gl/TSA123' });
  check('地圖連結：同一個連結用快取', flags.mapFetches === before);
  check('地圖連結：不是 Google 的網址不處理', api('resolveMapUrl', { url: 'https://evil.example.com/x' }).hit === null);
  check('地圖連結：完整網址直接取座標', api('resolveMapUrl', { url: 'https://www.google.com/maps/@25.1,121.5,15z' }).hit.lat === 25.1);
  check('地圖連結：要登入', api('resolveMapUrl', { url: 'https://maps.app.goo.gl/TSA123' }, 'bad').status === 401);
  flags.mapRedirects = null;
  flags.mapPage = null;
}

/* ---------- 記帳系統（Ledger.gs） ---------- */
{
  const book = (extra = {}) => ({ acc: [], tx: [], cat: [{ id: 'food', name: '餐飲', type: 'expense' }], plan: [], sch: [], files: {}, bud: {}, ...extra });
  const recOf = (u) => { ctx.__u = u; return JSON.parse(props[run('ledgerKey_(__u)')] || 'null'); };
  const fileOf = (u) => files.find((f) => f.id === recOf(u).fileId);
  const ledgerFolders = () => Object.keys(H.folderParents).filter((id) => H.folderParents[id] === props.LEDGER_ROOT_FOLDER_ID);
  const travelRows = rows('Trips').length;

  check('記帳：要登入', api('ledgerGet', {}, 'bad').status === 401);
  const g1 = api('ledgerGet', { name: '小明' }, 'good:L1');
  check('記帳：名單空白時第一位使用者自動加入，帳本是空的', g1.ok && g1.data === null && g1.rev === 0 && props.LEDGER_USERS === 'L1', JSON.stringify(g1));
  check('記帳：建立自己的資料夾（在「記帳資料」底下，名稱不含 userId）', ledgerFolders().length === 1 && /^folder-小明_[A-Z2-9]{6}$/.test(ledgerFolders()[0]) && !ledgerFolders()[0].includes('L1'));
  check('記帳：和旅程手帖的使用者名單分開', props.ALLOWED_USERS === '' && api('ledgerGet', {}, 'good:L2').status === 403);
  check('記帳：沒開通的人看到自己的代號，不建立資料夾', api('ledgerGet', {}, 'good:L2').error.includes('L2') && ledgerFolders().length === 1);
  check('記帳：再讀一次沿用同一個資料夾', api('ledgerGet', {}, 'good:L1').ok && ledgerFolders().length === 1);

  const data = book({ acc: [{ id: 'a1', name: '薪轉帳戶', kind: 'bank', cur: 'TWD', open: 1000, on: 1 }, { id: 'a2', name: '代管帳戶', kind: 'bank', cur: 'TWD', open: 500, on: 1, noSum: 1 }],
    tx: [{ id: 't1', type: 'expense', amt: 120, acc: 'a1', cat: 'food', date: '2027-01-08', note: '=1+1 <b>x</b> 🍱' }] });
  const s1 = api('ledgerSave', { baseRev: 0, data }, 'good:L1');
  check('記帳：儲存後版本加 1', s1.ok && s1.rev === 1, JSON.stringify(s1));
  const g2 = api('ledgerGet', {}, 'good:L1');
  check('記帳：讀回內容完全一致', JSON.stringify(g2.data) === JSON.stringify(data) && g2.rev === 1);
  const lb = H.ledgerBooks[recOf('L1').sheetId];
  check('記帳：試算表放在自己的資料夾，只有三個分頁', lb && lb.folderId === recOf('L1').folderId && Object.keys(lb.tabs).sort().join() === ['帳戶', '帳目', '預計收支'].sort().join());
  check('記帳：試算表內容正確，開頭是 = 的備註不會變成公式', lb.tabs['帳目'][1][0] === '2027-01-08' && lb.tabs['帳目'][1][2] === 120 && lb.tabs['帳目'][1][4] === '薪轉帳戶' && lb.tabs['帳目'][1][8] === "'=1+1 <b>x</b> 🍱");
  const sumCol = lb.tabs['帳戶'][0].indexOf('納入總金額');
  check('記帳：試算表標示帳戶是否納入總金額，沒設定的視為納入', sumCol > 0 && lb.tabs['帳戶'][1][sumCol] === '是' && lb.tabs['帳戶'][2][sumCol] === '否');
  check('記帳：不影響旅程手帖的資料', rows('Trips').length === travelRows);

  check('記帳：版本不符回 409，不覆蓋', api('ledgerSave', { baseRev: 0, data: book() }, 'good:L1').status === 409 && api('ledgerGet', {}, 'good:L1').data.tx.length === 1);
  check('記帳：格式錯誤回 400', ['x', null, [], { acc: 'x' }].every((d) => api('ledgerSave', { baseRev: 1, data: d }, 'good:L1').status === 400));
  check('記帳：太大回 413', api('ledgerSave', { baseRev: 1, data: book({ files: { x: 'a'.repeat(21 * 1024 * 1024) } }) }, 'good:L1').status === 413);
  flags.failSetContent = true;
  const sf = api('ledgerSave', { baseRev: 1, data: book() }, 'good:L1');
  flags.failSetContent = false;
  check('記帳：寫入失敗時版本不變', !sf.ok && recOf('L1').rev === 1 && api('ledgerGet', {}, 'good:L1').data.tx.length === 1);
  const sheetId = recOf('L1').sheetId;
  const keep = H.ledgerBooks[sheetId];
  delete H.ledgerBooks[sheetId];
  flags.failLedgerSheet = true;
  const s2 = api('ledgerSave', { baseRev: 1, data: book() }, 'good:L1');
  flags.failLedgerSheet = false;
  H.ledgerBooks[sheetId] = keep;
  check('記帳：試算表更新失敗時，正本仍然存好', s2.ok && s2.rev === 2 && fileOf('L1').text === JSON.stringify(book()));

  props.LEDGER_USERS = 'L1,L2';
  const gB = api('ledgerGet', { name: '小華' }, 'good:L2');
  const sB = api('ledgerSave', { baseRev: 0, data: book({ tx: [{ id: 'b1' }] }) }, 'good:L2');
  check('記帳：加入名單後有自己的資料夾與帳本', gB.ok && gB.data === null && sB.rev === 1 && ledgerFolders().length === 2);
  check('記帳：彼此看不到對方的帳', api('ledgerGet', {}, 'good:L1').data.tx.length === 0 && api('ledgerGet', {}, 'good:L2').data.tx[0].id === 'b1');
  check('記帳：網站送來的 userId 一律忽略', api('ledgerGet', { userId: 'L1', u: 'L1' }, 'good:L2').data.tx[0].id === 'b1');
  const sess = api('ledgerGet', {}, 'good:L2').session.token;
  check('記帳：可以用旅程手帖的登入憑證', apiS('ledgerGet', {}, sess).data.tx[0].id === 'b1');
  props.LEDGER_USERS = 'L1';
  check('記帳：移出名單後立即無法使用', apiS('ledgerGet', {}, sess).status === 403);
  props.LEDGER_USERS = 'L1,L2';
  tick();
  check('記帳：登出所有裝置後憑證失效', apiS('logout', {}, sess).ok && apiS('ledgerGet', {}, sess).status === 401);
  check('記帳：旅程手帖的 API 不受影響', api('list', {}, 'good:L1').ok);
}

/* ---------- 網站版本號 ---------- */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const cfgVersion = (fs.readFileSync(path.join(root, 'js/config.js'), 'utf8').match(/version: '(\d+)'/) || [])[1];
check('網站版本號：js/config.js 與 version.json 一致', !!cfgVersion && cfgVersion === JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).version, cfgVersion);

check('網站版本號：ledger/index.html 的 VER 與 version.json 一致', (fs.readFileSync(path.join(root, 'ledger/index.html'), 'utf8').match(/const VER='(\d+)'/) || [])[1] === cfgVersion);

const apiOf = (f) => (fs.readFileSync(path.join(root, f), 'utf8').match(/apiUrl: '([^']+)'/) || [])[1];
check('記帳系統：ledger/config.js 的 apiUrl 和 js/config.js 一致', !!apiOf('js/config.js') && apiOf('ledger/config.js') === apiOf('js/config.js'));

console.log(failures ? `\n${failures} 項失敗` : '\n全部通過');
process.exit(failures ? 1 : 0);
