// בדיקות אבטחה: מנסים את ההתקפות שנמצאו בסקירה ומוודאים שכולן נחסמות.
const assert = require('assert');
const http = require('http');
const WebSocket = require('ws');
delete process.env.DATABASE_URL; delete process.env.PUBLIC_URL;
process.env.PORT = '0';
process.env.TV_KEY = 'test-secret-key-123';
const { createDb } = require('../src/db');
const { main } = require('../src/server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(25); } throw new Error('timeout: ' + label); }
const get = (port, path, headers = {}) => new Promise((res, rej) => {
  http.get({ host: 'localhost', port, path, headers }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: b })); }).on('error', rej);
});

let R;   // החדר של הבדיקה
(async () => {
  const db = await createDb();
  const { port, openRoom, shutdown } = await main(db);
  R = await openRoom(); const game = R.game;
  const mk = (hello, opts) => {
    const c = { s: null, msgs: [], closed: null };
    c.ws = new WebSocket(`ws://localhost:${port}/ws`, opts);
    c.ws.on('message', (d) => { const m = JSON.parse(d); c.msgs.push(m); if (m.t === 'state') c.s = m.s; if (m.t === 'init') c.init = m; });
    c.ws.on('close', (code) => (c.closed = code));
    c.ws.on('unexpected-response', (q, r) => (c.rejected = r.statusCode));
    c.ws.on('error', () => {});
    c.send = (o) => c.ws.send(JSON.stringify(o));
    c.ready = new Promise((r) => { c.ws.on('open', r); c.ws.on('unexpected-response', r); }).then(() => { if (hello && c.ws.readyState === 1) c.send(hello); });
    return c;
  };
  const dev = (i) => 'sectest' + String(i).padStart(4, '0') + 'abcdefghij';

  // 1) כותרות אבטחה, בלי CORS פתוח, ו-healthz בלי פרטים
  for (const p of ['/', '/play', '/check', '/tv.js', '/api/join-info', '/healthz']) {
    const r = await get(port, p);
    assert.strictEqual(r.status, 200, p);
    assert(/frame-ancestors 'none'/.test(r.headers['content-security-policy'] || ''), 'CSP on ' + p);
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff', 'nosniff on ' + p);
    assert.strictEqual(r.headers['x-frame-options'], 'DENY');
    assert(!r.headers['access-control-allow-origin'], 'no wildcard CORS on ' + p);
  }
  assert.strictEqual((await get(port, '/healthz')).body, '{"ok":true}');
  assert(!/<script>/.test((await get(port, '/check')).body), 'no inline scripts (CSP-compatible)');
  console.log('PASS: security headers on every page, no wildcard CORS, minimal /healthz');

  // 2) קבצי קוד/תצורה לא נגישים
  for (const p of ['/src/server.js', '/package.json', '/.env', '/.git/HEAD', '/../src/server.js', '/%2e%2e/src/server.js', '/Dockerfile']) {
    const r = await get(port, p);
    assert(r.status === 404 || r.status === 400, p + ' -> ' + r.status);
    assert(!/require\(|"dependencies"|DATABASE_URL/.test(r.body), 'no source leaked for ' + p);
  }
  console.log('PASS: source and config files are not served');

  // 3) כותרת Host ענקית לא מפילה את השרת
  const big = await get(port, '/api/join-info', { 'X-Forwarded-Host': 'a'.repeat(5000) + '.example' });
  assert(big.status === 400 || big.status === 500, 'oversized host rejected: ' + big.status);
  assert.strictEqual((await get(port, '/healthz')).status, 200, 'server still up');
  console.log('PASS: oversized X-Forwarded-Host does not crash the server');

  // 4) WebSocket מאתר זר נחסם
  const evil = mk(null, { headers: { Origin: 'https://evil.example' } }); await evil.ready;
  assert.strictEqual(evil.rejected, 403, 'cross-site websocket rejected');
  console.log('PASS: cross-site WebSocket connections are rejected');

  // 5) מסך בלי מפתח (כש-TV_KEY מוגדר) – צפייה בלבד, לא יכול להתחיל/לאפס
  const players = []; for (let i = 0; i < 3; i++) { const p = mk({ t: 'hello', role: 'player', room: R.code, deviceId: dev(i), name: 'P' + i }); await p.ready; players.push(p); }
  const fakeTv = mk({ t: 'hello', role: 'tv', room: R.code }); await fakeTv.ready;
  await waitFor(() => fakeTv.init, 'fake tv init');
  assert.strictEqual(fakeTv.init.control, false, 'TV without key has no control');
  await waitFor(() => fakeTv.s && fakeTv.s.players.length === 3, 'viewer sees state');
  fakeTv.send({ t: 'start' }); fakeTv.send({ t: 'restart' }); fakeTv.send({ t: 'lobby' }); await sleep(300);
  assert.strictEqual(game.phase, 'lobby', 'viewer cannot start the game');
  // 6) טלפון לא יכול להפוך למסך: hello שני על אותו חיבור מתעלמים ממנו
  players[0].send({ t: 'hello', role: 'tv', room: R.code, token: R.token, key: 'test-secret-key-123' }); await sleep(150);
  players[0].send({ t: 'start' }); await sleep(300);
  assert.strictEqual(game.phase, 'lobby', 'a phone cannot switch role to TV on the same connection');
  console.log('PASS: TV control requires the key; phones cannot switch to the TV role');

  // 7) מזהה מכשיר שאינו מחרוזת (מערך) נדחה
  const arr = mk({ t: 'hello', role: 'player', room: R.code, deviceId: [dev(99)] }); await arr.ready;
  await waitFor(() => arr.msgs.find((m) => m.t === 'error'), 'array deviceId rejected');
  assert.strictEqual(game.players.length, 3);
  // 8) אותו מכשיר בשני חיבורים בו-זמנית – בלי כפילות
  const d1 = mk({ t: 'hello', role: 'player', room: R.code, deviceId: dev(50), name: 'X' }), d2 = mk({ t: 'hello', role: 'player', room: R.code, deviceId: dev(50), name: 'X' });
  await Promise.all([d1.ready, d2.ready]); await sleep(300);
  assert.strictEqual(game.players.filter((p) => p.deviceId === dev(50)).length, 1, 'no duplicate player from parallel joins');
  console.log('PASS: malformed device ids rejected; parallel joins do not duplicate players');

  // 9) מסך עם מפתח: שולט, ויכול להסיר שחקן מזויף מהלובי (והוא לא חוזר)
  const tv = mk({ t: 'hello', role: 'tv', room: R.code, token: R.token, key: 'test-secret-key-123' }); await tv.ready;
  await waitFor(() => tv.init && tv.init.control === true, 'real tv control');
  const victimId = game.byDevice(dev(50)).id;
  tv.send({ t: 'kick', id: victimId });
  await waitFor(() => !game.byDevice(dev(50)), 'kicked');
  const again = mk({ t: 'hello', role: 'player', room: R.code, deviceId: dev(50), name: 'X' }); await again.ready;
  await waitFor(() => again.msgs.find((m) => m.t === 'error'), 'kicked device cannot rejoin');
  players[1].send({ t: 'kick', id: players[2].s ? game.byDevice(dev(2)).id : 0 }); await sleep(200);
  assert(game.byDevice(dev(2)), 'a phone cannot kick anyone');
  tv.send({ t: 'start' });
  await waitFor(() => game.phase === 'rolling', 'tv with key starts');
  console.log('PASS: TV with key controls the game and can remove fake players; phones cannot');

  // 10) הודעות זבל לא מפילות את השרת
  const junk = mk(null); await junk.ready;
  for (const raw of ['not json', '[1,2]', '{"t":"answer","i":"x"}', '{"t":"vote","i":{"__proto__":1}}', '{"__proto__":{"polluted":1},"t":"peek","deviceId":"x"}', '{"t":"rename","name":{"a":1}}']) junk.ws.send(raw);
  await sleep(300);
  assert.strictEqual({}.polluted, undefined, 'no prototype pollution');
  assert.strictEqual((await get(port, '/healthz')).status, 200, 'server still up after junk');
  console.log('PASS: junk/malicious messages are ignored safely');

  await shutdown(); process.exit(0);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
