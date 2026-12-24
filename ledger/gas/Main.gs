/* ============================================================
 * 進入點：POST <網頁應用程式網址>，內容是 text/plain 的 JSON
 *   { action, idToken | session, ...參數 }
 * 回應：{ ok: true, ... } 或 { ok: false, status, error }
 * Apps Script 讀不到 HTTP header，也不能自訂狀態碼，所以憑證放在內容裡、結果看 ok。
 * 登入方式和旅程手帖相同：第一次用 LINE 的 ID token（1 小時），之後改用後端發的 30 天憑證。
 * ============================================================ */

function doGet() {
  return ContentService.createTextOutput('記帳 API 運作中');
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, status: 400, error: '格式錯誤' });
  }
  try {
    return json_(Object.assign({ ok: true }, handleApi_(body)));
  } catch (err) {
    if (!err.status) console.error(err && err.stack); // 不記錄帳務內容與憑證
    return json_({ ok: false, status: err.status || 500, error: err.status ? err.message : '伺服器錯誤，請稍後再試' });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function apiError_(status, message) {
  return Object.assign(new Error(message), { status });
}

function handleApi_(body) {
  const auth = authenticate_(body);
  const userId = auth.userId;
  checkAllowed_(userId);
  const result = apiAction_(userId, body);
  if (auth.renew) result.session = issueSession_(userId);
  return result;
}

function apiAction_(userId, body) {
  switch (body.action) {
    case 'get':
      return withLock_(() => loadLedger_(userId, body.name));

    case 'save': {
      const text = JSON.stringify(body.data === undefined ? null : body.data);
      checkLedger_(body.data, text);
      return withLock_(() => saveLedger_(userId, text, Number(body.baseRev)));
    }

    case 'logoutAll':
      withLock_(() => revokeSessions_(userId));
      return {};

    default:
      throw apiError_(400, '未知的動作');
  }
}

/* ---------- 登入 ---------- */
function authenticate_(body) {
  if (body.session) {
    const p = verifySession_(body.session);
    return { userId: p.u, renew: Date.now() - p.iat > SESSION_RENEW_DAYS * 86400000 };
  }
  return { userId: verifyIdToken_(body.idToken), renew: true };
}

function sessionSecret_() {
  let s = prop_('SESSION_SECRET');
  if (!s) {
    s = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    setProp_('SESSION_SECRET', s);
  }
  return s;
}

function sessionSig_(body) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, sessionSecret_())).replace(/=+$/, '');
}

/** 登入憑證：「內容.簽章」，內容是 { u: userId, iat: 發出時間, exp: 到期時間 } */
function issueSession_(userId) {
  const iat = Date.now();
  const exp = iat + SESSION_DAYS * 86400000;
  const body = Utilities.base64EncodeWebSafe(JSON.stringify({ u: userId, iat, exp })).replace(/=+$/, '');
  return { token: `${body}.${sessionSig_(body)}`, exp };
}

function verifySession_(token) {
  const [body, sig] = String(token).split('.');
  let p = null;
  if (body && sig && sig === sessionSig_(body)) {
    try {
      p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(body)).getDataAsString());
    } catch (err) {
      p = null;
    }
  }
  if (!p || typeof p.u !== 'string' || !(p.exp > Date.now()) || p.iat < sessionsFrom_(p.u)) {
    throw apiError_(401, '登入已過期，請重新登入');
  }
  return p;
}

function verifyIdToken_(token) {
  if (!token) throw apiError_(401, '請先登入 LINE');
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token);
  const cacheKey = `idt_${Utilities.base64EncodeWebSafe(digest).slice(0, 43)}`;
  const cache = CacheService.getScriptCache();
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post',
    payload: { id_token: token, client_id: LOGIN_CHANNEL_ID },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw apiError_(401, '登入已過期，請重新登入');
  const data = JSON.parse(res.getContentText());
  const ttl = Math.min(600, data.exp - Math.floor(Date.now() / 1000));
  if (ttl > 5) cache.put(cacheKey, data.sub, ttl);
  return data.sub;
}

/** 名單留空時，第一位登入的人成為唯一使用者；之後要加人，到指令碼屬性的 ALLOWED_USERS 補上 */
function checkAllowed_(userId) {
  let allowed = prop_('ALLOWED_USERS').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.length) {
    withLock_(() => {
      allowed = prop_('ALLOWED_USERS').split(',').map((s) => s.trim()).filter(Boolean);
      if (!allowed.length) {
        setProp_('ALLOWED_USERS', userId);
        allowed = [userId];
      }
    });
  }
  if (!allowed.includes(userId)) {
    throw apiError_(403, `這個 LINE 帳號還沒開通。請把這組代號交給管理員加入名單：${userId}`);
  }
}
