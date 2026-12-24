/* 測試用：以假的 Google／LINE 服務載入 gas/*.gs；post() 等同網站呼叫 doPost */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

/* ---------- 假服務 ---------- */
const props = {};
const cache = new Map();
const flags = { lockBusy: false, failSheet: false };
const drive = { folders: {}, files: {}, seq: 0 };
const sheets = {};

function folder(id) {
  const f = drive.folders[id];
  if (!f) throw new Error('No item with the given ID could be found');
  return {
    getId: () => id,
    isTrashed: () => !!f.trashed,
    createFolder: (name) => newFolder(name, id),
    createFile: (name, content, mime) => newFile(name, content, mime, id),
  };
}
function newFolder(name, parent) {
  const id = `folder${++drive.seq}`;
  drive.folders[id] = { name, parent };
  return folder(id);
}
function newFile(name, content, mime, parent) {
  const id = `file${++drive.seq}`;
  drive.files[id] = { name, content, mime, parent };
  return file(id);
}
function file(id) {
  const f = drive.files[id];
  if (!f) throw new Error('No item with the given ID could be found');
  return {
    getId: () => id,
    getBlob: () => ({ getDataAsString: () => f.content }),
    setContent(c) { f.content = c; return this; },
    moveTo(fd) { f.parent = fd.getId(); return this; },
  };
}
function makeSpreadsheet(id) {
  const tabs = { 工作表1: [] };
  const sheetObj = (name) => ({
    getName: () => name,
    clearContents() { tabs[name] = []; return this; },
    getRange: (r, c, nr, nc) => ({ setValues(v) { assert.strictEqual(v.length, nr); v.forEach((row) => assert.strictEqual(row.length, nc)); tabs[name] = v; return this; } }),
    setFrozenRows() {},
  });
  return {
    tabs,
    getId: () => id,
    getSheetByName: (n) => (tabs[n] ? sheetObj(n) : null),
    insertSheet: (n) => { tabs[n] = []; return sheetObj(n); },
    getSheets: () => Object.keys(tabs).map(sheetObj),
    deleteSheet: (sh) => { delete tabs[sh.getName()]; },
  };
}

const ctx = {
  console: { log() {}, warn() {}, error() {} },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
  LockService: { getScriptLock: () => ({ waitLock() { if (flags.lockBusy) throw new Error('Lock timeout'); }, releaseLock() {} }) },
  Utilities: {
    formatDate: () => '2027-01-09 10:00:00',
    getUuid: () => crypto.randomUUID(),
    newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
    computeDigest: (a, s) => [...crypto.createHash('sha256').update(s).digest()],
    computeHmacSha256Signature: (v, k) => [...crypto.createHmac('sha256', k).update(v).digest()],
    base64EncodeWebSafe: (b) => Buffer.from(typeof b === 'string' ? Buffer.from(b, 'utf8') : b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64DecodeWebSafe: (s) => [...Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')],
    DigestAlgorithm: { SHA_256: 'sha256' },
  },
  DriveApp: {
    createFolder: (name) => newFolder(name, ''),
    getFolderById: folder,
    getFileById: (id) => (drive.files[id] ? file(id) : (sheets[id] ? { moveTo() { return this; } } : file(id))),
  },
  SpreadsheetApp: {
    create: () => { if (flags.failSheet) throw new Error('quota'); const id = `ss${++drive.seq}`; sheets[id] = makeSpreadsheet(id); return sheets[id]; },
    openById: (id) => { if (!sheets[id]) throw new Error('missing'); return sheets[id]; },
  },
  ContentService: { createTextOutput: (s) => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  UrlFetchApp: {
    fetch(url, opt) {
      assert.ok(url.includes('oauth2/v2.1/verify'));
      assert.strictEqual(opt.payload.client_id, '2011768794');
      const ok = opt.payload.id_token.startsWith('good:');
      return { getResponseCode: () => (ok ? 200 : 400), getContentText: () => JSON.stringify({ sub: opt.payload.id_token.slice(5), exp: Math.floor(Date.now() / 1000) + 3600 }) };
    },
  },
};
vm.createContext(ctx);
const dir = path.join(__dirname, '..');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.gs'))) {
  vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
}
const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).s);

module.exports = { ctx, post, props, drive, sheets, flags, cache };
