// חדרים: שתי משפחות משחקות במקביל – הפרדה מוחלטת, שליטה רק מהטלוויזיה של החדר, ושחזור אחרי הפעלה מחדש.
const assert = require('assert');
const http = require('http');
const { newDb } = require('pg-mem');
const WebSocket = require('ws');
delete process.env.TV_KEY; delete process.env.PUBLIC_URL; process.env.PORT = '0';
const { createDb } = require('../src/db');
const { main } = require('../src/server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(20); } throw new Error('timeout: ' + label); }
const get = (port, path) => new Promise((res, rej) => http.get({ host: 'localhost', port, path }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res(JSON.parse(b))); }).on('error', rej));

(async () => {
  const { Pool } = newDb({ noAstCoverageCheck: true }).adapters.createPg(); const pool = new Pool();
  let srv = await main(await createDb(pool));
  const mk = async (hello) => { const c = { s: null, msgs: [] }; c.ws = new WebSocket(`ws://localhost:${srv.port}/ws`);
    c.ws.on('message', (d) => { const m = JSON.parse(d); c.msgs.push(m); if (m.t === 'state') { c.s = m.s; c.you = m.you; } if (m.t === 'init') c.init = m; if (m.t === 'error') c.err = m; if (m.t === 'peek') c.peek = m; });
    c.send = (o) => c.ws.send(JSON.stringify(o)); await new Promise((r) => c.ws.on('open', r)); if (hello) c.send(hello); return c; };
  const dev = (x) => 'roomtest-' + x + '-abcdefghij';
  const tv = (o = {}) => mk({ t: 'hello', role: 'tv', ...o }), phone = (room, d) => mk({ t: 'hello', role: 'player', room, deviceId: dev(d), name: d });

  const A = await tv(), B = await tv();
  await waitFor(() => A.init && B.init && A.s && B.s, 'two TVs');
  const ra = A.init.room, rb = B.init.room, ta = A.init.token;
  assert(/^[2-9A-Z]{6}$/.test(ra) && ra !== rb && ta && ta !== B.init.token, 'each TV gets its own code and secret');
  const ja = await get(srv.port, '/api/join-info?room=' + ra), jb = await get(srv.port, '/api/join-info?room=' + rb);
  assert(ja.url.endsWith('/play?r=' + ra) && jb.url.endsWith('/play?r=' + rb) && ja.svg !== jb.svg, 'each QR leads to its own room');
  console.log('PASS: every TV gets a unique room and QR');

  const a1 = await phone(ra, 'a1'), a2 = await phone(ra.toLowerCase(), 'a2'), b1 = await phone(rb, 'b1');
  await waitFor(() => A.s.players.length === 2 && B.s.players.length === 1, 'players in their rooms');
  A.send({ t: 'theme', id: 'purim' }); await waitFor(() => A.s.theme.id === 'purim', 'theme A'); await sleep(150);
  assert.strictEqual(B.s.theme.id, 'hanukkah', 'theme of room B is untouched');
  A.send({ t: 'start' }); await waitFor(() => A.s.phase === 'question', 'A plays');
  assert.strictEqual(B.s.phase, 'lobby', 'room B did not start');
  const nB = B.msgs.length, nb1 = b1.msgs.length;
  const cur = [a1, a2].find((p) => p.you === A.s.turnPlayerId);
  b1.send({ t: 'answer', i: 0 }); b1.send({ t: 'surprise', opt: 2 }); await sleep(200);
  assert.strictEqual(A.s.phase, 'question', 'a phone from room B cannot act in room A');
  A.send({ t: 'pause' }); await waitFor(() => A.s.onHold, 'A paused'); A.send({ t: 'resume' }); await waitFor(() => !A.s.onHold, 'A resumed');
  B.send({ t: 'lobby' }); B.send({ t: 'kick', id: 2 });   // מספר 2 קיים רק בחדר A
  await sleep(200);
  assert(A.s.phase === 'question' && A.s.players.length === 2, 'TV B cannot control room A');
  assert(!JSON.stringify([...B.msgs, ...b1.msgs]).includes('"a1"') && !JSON.stringify([...A.msgs, ...a1.msgs]).includes('"b1"'), 'no player data leaks between rooms');
  assert(b1.msgs.length - nb1 <= 2, 'activity in room A sends nothing to phones in room B');
  void nB; void cur;
  console.log('PASS: two families play at the same time with no crossover');

  const spy = await tv({ room: ra }); await waitFor(() => spy.init, 'spy');
  assert(spy.init.control === false && !spy.init.token, 'knowing the code does not give control, and the secret is never revealed');
  const thief = await tv({ room: ra, token: 'wrong' }); await waitFor(() => thief.init, 'thief');
  assert(thief.init.room !== ra, 'a wrong secret gets a separate room');
  const lost = await phone('ZZZZZZ', 'x'); await waitFor(() => lost.err, 'unknown room'); assert.strictEqual(lost.err.code, 'room');
  const old = await mk({ t: 'hello', role: 'player', deviceId: dev('old') }); await waitFor(() => old.err, 'no room'); assert.strictEqual(old.err.code, 'room');
  console.log('PASS: control needs the TV secret; unknown or missing codes are refused');

  // תקלה רגעית במסד או עומס: הטלוויזיה מנסה שוב ולא מאבדת את החדר שלה
  const realGet = srv.rooms.get; srv.rooms.get = async () => { throw new Error('db down (test)'); };
  const A9 = await tv({ room: ra, token: ta }); await waitFor(() => A9.msgs.length, 'answer during outage');
  assert(A9.msgs[0].t === 'busy' && !A9.init, 'a temporary failure never replaces the room'); srv.rooms.get = realGet;
  console.log('PASS: a temporary failure does not make a TV lose its room');

  // אותו טלפון בשני חדרים = שני שחקנים נפרדים
  const both = await phone(rb, 'a1'); await waitFor(() => B.s.players.length === 2, 'same phone in room B');
  assert.strictEqual(A.s.players.find((p) => p.name === 'a1').connected, true); both.ws.close(); await waitFor(() => B.s.players.some((p) => !p.connected), 'left B');
  assert.strictEqual(A.s.players.find((p) => p.name === 'a1').connected, true, 'leaving room B does not disconnect the phone in room A');
  console.log('PASS: the same phone in two rooms is two separate players');

  // הפעלה מחדש של השרת: כל חדר חוזר למשחק שלו
  const poolEnd = pool.end; pool.end = async () => {};
  srv.rooms.map.forEach((r) => r.clients.forEach((c) => c.ws.terminate())); await sleep(100); await srv.shutdown();
  srv = await main(await createDb(pool)); pool.end = poolEnd;
  const A2 = await tv({ room: ra, token: ta }), B2 = await tv({ room: rb, token: B.init.token });
  await waitFor(() => A2.s && B2.s, 'TVs are back');
  assert(A2.init.room === ra && A2.init.control === true && A2.s.phase === 'paused' && A2.s.players.length === 2 && A2.s.theme.id === 'purim', 'room A got its own game back');
  assert.strictEqual(B2.s.phase, 'lobby', 'room B did not receive the game of room A');
  await phone(ra, 'a1'); await waitFor(() => A2.s.phase === 'rolling', 'game A continues');
  console.log('PASS: after a server restart every room gets back its own game');

  // חדר ריק יורד מהזיכרון, וחוזר כשהטלוויזיה חוזרת
  B2.ws.close(); await sleep(150); srv.rooms.sweep(Date.now() + 31 * 60000);
  assert(!srv.rooms.map.has(rb) && srv.rooms.map.has(ra), 'only the empty room is unloaded');
  const B3 = await tv({ room: rb, token: B.init.token }); await waitFor(() => B3.init, 'B again'); assert.strictEqual(B3.init.room, rb);
  console.log('PASS: empty rooms are unloaded and can be reopened');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
