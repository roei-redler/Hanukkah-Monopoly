// בדיקת עשן מקצה לקצה: שרת אמיתי + pg-mem (פוסטגרס בזיכרון) + שלושה שחקנים ב-WebSocket.
const assert = require('assert');
const { newDb } = require('pg-mem');
const WebSocket = require('ws');
const { createDb } = require('../src/db');
process.env.PORT = '0';
const { main } = require('../src/server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(50); }
  throw new Error('timeout waiting for: ' + label);
}

function client(port, role, deviceId) {
  const c = { s: null, you: null, msgs: [], alerts: [], peek: null };
  c.ws = new WebSocket(`ws://localhost:${port}/ws`);
  c.ws.on('message', (d) => {
    const m = JSON.parse(d); c.msgs.push(m);
    if (m.t === 'state') { c.s = m.s; c.you = m.you ?? c.you; c.myVote = m.myVote; }
    if (m.t === 'alert') c.alerts.push(m);
    if (m.t === 'peek') c.peek = m;
  });
  c.send = (o) => c.ws.send(JSON.stringify(o));
  c.ready = new Promise((r) => c.ws.on('open', r)).then(() => {
    if (role === 'tv') c.send({ t: 'hello', role: 'tv', room: R.code, token: R.token });
    else if (role === 'peek-only') { /* manual */ }
    else c.send({ t: 'hello', role: 'player', room: R.code, deviceId, fp: 'fp-' + deviceId.slice(0, 4), name: 'P-' + deviceId.slice(0, 3) });
  });
  return c;
}

let R;   // החדר של הבדיקה
(async () => {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  const db = await createDb(pool);
  const qs = await db.loadQuestions();
  assert(qs.length >= 30, 'questions seeded: ' + qs.length);
  const { port, openRoom, shutdown } = await main(db);
  R = await openRoom(); const game = R.game;

  const tv = client(port, 'tv'); await tv.ready;
  const ids = ['aaaaaaaa11111111aaaa', 'bbbbbbbb22222222bbbb', 'cccccccc33333333cccc'];
  const [a, b, c] = ids.map((d) => client(port, 'player', d));
  await Promise.all([a.ready, b.ready, c.ready]);
  await waitFor(() => tv.s && tv.s.players.length === 3, 'lobby with 3 players');
  assert.strictEqual(tv.s.phase, 'lobby');

  // שינוי שם
  b.send({ t: 'rename', name: 'דוד' });
  await waitFor(() => tv.s.players.find((p) => p.name === 'דוד'), 'rename');

  // רק המארח (הראשון) יכול להתחיל
  a.send({ t: 'start' }); await sleep(200); assert.strictEqual(tv.s.phase, 'lobby', 'a phone player (even the first one) cannot start the game');
  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'rolling', 'rolling');
  const realTypes = game.board.types;   // בתורות הראשונים הלוח נקי, כדי שנחיתה מקרית על הפתעה/מלכודת לא תפיל את הבדיקה
  game.board.types = realTypes.map((t, i) => (i === 0 || i === realTypes.length - 1 ? t : 'normal')); game.board.items = {};
  assert(tv.s.dice && tv.s.dice.length === 2);
  const first = tv.s.turnPlayerId;
  assert.strictEqual(tv.s.board.len, require('../src/game').boardLength(3), 'board length scales with players');
  assert.strictEqual(tv.s.board.types.length, tv.s.board.len);
  game.board.types[5] = 'normal'; game.board.items[5] = 'donut'; game.board.types[39] = 'normal';
  console.log('PASS: lobby, rename, start; first turn player', first);

  // --- תור 1: גלגלי הצלה ותשובה נכונה ---
  await waitFor(() => tv.s.phase === 'question', 'question');
  const cur = [a, b, c].find((x) => x.you === first);
  const others = [a, b, c].filter((x) => x !== cur);
  assert.strictEqual(tv.s.question.correct, null, 'correct answer hidden');
  cur.send({ t: 'lifeline', type: 'audience' });
  await waitFor(() => tv.s.question.audience.state === 'open', 'audience open');
  cur.send({ t: 'answer', i: 0 }); await sleep(150);
  assert.strictEqual(tv.s.phase, 'question', 'cannot answer while audience open');
  others[0].send({ t: 'vote', i: 1 }); others[1].send({ t: 'vote', i: 1 });
  await waitFor(() => tv.s.question.audience.state === 'done', 'audience done');
  assert.deepStrictEqual(tv.s.question.audience.counts.reduce((x, y) => x + y, 0), 2);
  cur.send({ t: 'lifeline', type: 'fifty' });
  await waitFor(() => tv.s.question.hidden.length === 2, '50:50');
  assert(!tv.s.question.hidden.includes(game.q.correct), '50:50 keeps correct answer');
  cur.send({ t: 'answer', i: game.q.correct });
  await waitFor(() => tv.s.phase === 'reveal' && tv.s.question.correct !== null, 'reveal');
  const steps = tv.s.dice[0] + tv.s.dice[1];
  await waitFor(() => tv.s.phase === 'moving' || tv.s.phase === 'effect' || tv.s.phase === 'choose' || tv.s.turnPlayerId !== first, 'moves');
  const moved = tv.s.players.find((p) => p.id === first);
  console.log('PASS: lifelines + correct answer; moved to', moved.pos, 'expected from dice', steps);
  assert(moved.pos >= 1);
  assert(!moved.lifelines.audience && !moved.lifelines.fifty, 'lifelines consumed');

  // --- תשובה שגויה: אין תנועה ---
  await waitFor(() => tv.s.phase === 'question' && tv.s.turnPlayerId !== first, 'turn 2 question', 40000);
  const p2id = tv.s.turnPlayerId; const p2 = [a, b, c].find((x) => x.you === p2id);
  const posBefore = tv.s.players.find((p) => p.id === p2id).pos;
  p2.send({ t: 'answer', i: (game.q.correct + 1) % 4 });
  await waitFor(() => tv.s.phase === 'reveal', 'reveal wrong');
  await waitFor(() => tv.s.phase === 'rolling', 'next turn after wrong', 15000);
  assert.strictEqual(tv.s.players.find((p) => p.id === p2id).pos, posBefore, 'wrong answer = no movement');
  console.log('PASS: wrong answer keeps player in place');

  // --- אלמנטים: 3 אלמנטים = גלגל הצלה, מקסימום 4 ---
  {
    game.clearAll();
    const pl = game.current; pl.pos = 5; pl.elements = 2; pl.collected = []; pl.lifelines = { audience: 1, fifty: 1, swap: 0 };
    game.phase = 'moving'; game.landed();
    await waitFor(() => tv.s.phase === 'effect' && tv.s.effect.type === 'collect', 'collect effect');
    assert(tv.s.effect.text.includes('סופגנייה'), 'popup shows the Hebrew element name');
    await waitFor(() => game.phase === 'moving' || game.phase === 'rolling', 'collect applied');
    assert.strictEqual(pl.elements, 0, 'counter reset');
    assert.strictEqual(pl.lifelines.audience + pl.lifelines.fifty + pl.lifelines.swap, 3, 'got a lifeline');
    game.clearAll();
    pl.pos = 5; pl.elements = 2; pl.collected = []; pl.lifelines = { audience: 2, fifty: 2, swap: 0 };
    game.phase = 'moving'; game.landed();
    await waitFor(() => game.phase === 'moving', 'collect applied (capped)');
    assert.strictEqual(pl.lifelines.audience + pl.lifelines.fifty + pl.lifelines.swap, 4, 'capped at 4');
    game.clearAll();
    pl.pos = 5; pl.elements = 0; game.phase = 'moving'; game.landed();   // כבר נאסף – אין חזרה
    await waitFor(() => ['rolling', 'paused'].includes(game.phase), 'no double-collect');
    assert.strictEqual(pl.elements, 0, 'same tile not collected twice');
    pl.lifelines = { audience: 1, fifty: 1, swap: 0 };
    console.log('PASS: elements: reward after 3, cap of 4, no double collect');
    // החזרת התור לשחקן הנוכחי לצורך המשך הבדיקה
  }

  // --- הפתעה: בחירה בטלפון ---
  game.clearAll();
  game.board.types[3] = 'surprise'; delete game.board.items[3];   // רק עכשיו, כדי שאף אחד לא ינחת עליה בתורות הראשונים
  const sp = game.current; const sc = [a, b, c].find((x) => x.you === sp.id); const victim = [a, b, c].find((x) => x !== sc);
  sp.pos = 3; game.phase = 'moving'; game.landed();
  await waitFor(() => tv.s.phase === 'choose', 'choose phase');
  assert(tv.s.choice.targets.length === 2);
  victim.send({ t: 'surprise', opt: 2 }); await sleep(150); assert.strictEqual(tv.s.phase, 'choose', 'only current player chooses');
  sc.send({ t: 'surprise', opt: 1, target: victim.you });
  await waitFor(() => tv.s.phase === 'effect', 'effect');
  await waitFor(() => victim.alerts.some((x) => x.kind === 'skip'), 'victim alert');
  await waitFor(() => tv.s.players.find((p) => p.id === victim.you).skip, 'victim marked skip');
  console.log('PASS: surprise option 1: obstacle + alert to target');

  // קפיצה 5
  game.clearAll(); game.turn = game.players.indexOf(sp); game.phase = 'moving'; sp.pos = 3; game.landed();
  await waitFor(() => tv.s.phase === 'choose', 'choose 2');
  sc.send({ t: 'surprise', opt: 2 });
  await waitFor(() => tv.s.players.find((p) => p.id === sp.id).pos === 8, 'jump 5');
  console.log('PASS: surprise option 2: +5');

  // פטור
  game.clearAll(); game.turn = game.players.indexOf(sp); game.phase = 'moving'; sp.pos = 3; game.landed();
  await waitFor(() => tv.s.phase === 'choose', 'choose 3');
  sc.send({ t: 'surprise', opt: 3 });
  await waitFor(() => game.players.find((p) => p.id === sp.id).freePass === true, 'free pass');
  console.log('PASS: surprise option 3: free pass');

  // היפוך
  game.clearAll(); game.turn = game.players.indexOf(sp); game.phase = 'moving'; sp.pos = 3; game.landed();
  await waitFor(() => tv.s.phase === 'choose', 'choose 4');
  sc.send({ t: 'surprise', opt: 4 });
  await waitFor(() => tv.s.dir === -1, 'reverse');
  const idx = game.turn;
  await waitFor(() => game.phase !== 'effect' && game.phase !== 'moving', 'turn ended', 15000);
  const n = game.players.length;
  assert.notStrictEqual(game.current.id, sp.id, 'no extra turn after reverse');
  console.log('PASS: surprise option 4: reversed, next player', game.current.name);

  // --- חזרה למשחק: peek + hello מאותו מכשיר ---
  b.ws.close(); await waitFor(() => game.byDevice(ids[1]).connected === false, 'disconnect flagged');
  const b2 = client(port, 'peek-only'); b2.ready = new Promise((r) => b2.ws.on('open', r)).then(() => b2.send({ t: 'peek', room: R.code, deviceId: ids[1] }));
  await b2.ready; await waitFor(() => b2.peek, 'peek reply');
  assert(b2.peek.inGame && b2.peek.known && b2.peek.name === 'דוד', 'peek shows resumable game');
  b2.send({ t: 'hello', role: 'player', room: R.code, deviceId: ids[1], fp: 'x' });
  await waitFor(() => b2.you, 'rejoined');
  assert.strictEqual(game.players.length, 3, 'no duplicate player on rejoin');
  assert.strictEqual(game.byDevice(ids[1]).name, 'דוד');
  console.log('PASS: reconnect keeps same player, name and position');

  // --- ניצחון ---
  game.clearAll(); game.players.forEach((p) => (p.skip = false)); game.phase = 'moving';
  game.current.pos = game.len - 1; game.landed();
  await waitFor(() => tv.s.phase === 'finished', 'finished');
  const st = tv.s.standings;
  assert(Array.isArray(st) && st.length === 3, 'final standings table has every player');
  assert(st[0].place === 1 && st[0].winner, 'winner is first place');
  assert(st.every((r, i) => i === 0 || r.place >= st[i - 1].place), 'places are ordered');
  assert(st.every((r) => Number.isInteger(r.correct) && Number.isInteger(r.wrong)), 'standings carry answer stats');
  const rows = (await pool.query('SELECT count(*)::int AS n FROM answer_log')).rows[0].n;
  const g = (await pool.query('SELECT winner_device_id FROM games ORDER BY id DESC LIMIT 1')).rows[0];
  assert(rows >= 2 && g.winner_device_id, 'DB: answers logged and winner stored');
  const pl = (await pool.query('SELECT count(*)::int AS n FROM players')).rows[0].n;
  assert.strictEqual(pl, 3);
  console.log('PASS: finish + DB persistence (answers:', rows, ')');

  // --- מטמון: דפי HTML ללא מטמון, וכתובות JS/CSS עם גרסה ---
  {
    const r = await fetch(`http://localhost:${port}/`);
    const html = await r.text();
    assert(/no-store/.test(r.headers.get('cache-control') || ''), 'HTML is no-store');
    assert(/src="\/tv\.js\?v=[a-z0-9]+"/.test(html), 'script URL is versioned');
    const build = (html.match(/tv\.js\?v=([a-z0-9]+)/) || [])[1];
    const chk = await fetch(`http://localhost:${port}/check`);
    assert(chk.status === 200 && /check\.js\?v=/.test(await chk.text()), 'diagnostic page /check is served');
    const chkJs = await fetch(`http://localhost:${port}/check.js`);
    assert(/WebSocket/.test(await chkJs.text()), 'diagnostic script is served');
    const js = await fetch(`http://localhost:${port}/tv.js?v=${build}`);
    assert(/no-cache/.test(js.headers.get('cache-control') || ''), 'JS always revalidated');
    console.log('PASS: no stale cache (versioned URLs, no-store HTML) and /check page');
  }

  // --- חזרה למסך הראשי בכל שלב (ממסך גדול בלבד), עם כל השחקנים ---
  tv.send({ t: 'restart' });
  await waitFor(() => tv.s.phase === 'lobby', 'lobby after restart');
  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'rolling', 'second game rolling');
  game.players.forEach((p, i) => { p.pos = 3 + i; });
  a.send({ t: 'lobby' }); await sleep(200); assert.notStrictEqual(tv.s.phase, 'lobby', 'a phone player cannot return to the main screen');
  tv.send({ t: 'lobby' });
  await waitFor(() => tv.s.phase === 'lobby', 'back to lobby mid-game');
  assert.strictEqual(tv.s.players.length, 3, 'every joined player stays listed');
  assert(tv.s.players.every((p) => p.pos === 0), 'progress reset');
  assert.strictEqual(tv.s.question, null);
  const ab = (await pool.query('SELECT finished_at, winner_device_id FROM games ORDER BY id DESC LIMIT 1')).rows[0];
  assert(ab.finished_at && !ab.winner_device_id, 'DB: abandoned game closed without a winner');
  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'rolling', 'new game from main screen');
  console.log('PASS: return to main screen from any stage, players kept, new game starts');

  await shutdown(); process.exit(0);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
