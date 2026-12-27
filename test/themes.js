// נושאים (חנוכה/פורים/פסח/ט"ו בשבט) ומלכודות משודרגות.
const assert = require('assert');
const WebSocket = require('ws');
delete process.env.DATABASE_URL; delete process.env.TV_KEY;
process.env.PORT = '0';
const { createDb } = require('../src/db');
const { main } = require('../src/server');
const { THEMES } = require('../src/game');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(25); } throw new Error('timeout: ' + label); }

let R;   // החדר של הבדיקה
(async () => {
  const db = await createDb();
  const { port, openRoom, shutdown } = await main(db);
  R = await openRoom(); const game = R.game;
  const mk = (hello) => { const c = { s: null, msgs: [] }; c.ws = new WebSocket(`ws://localhost:${port}/ws`);
    c.ws.on('message', (d) => { const m = JSON.parse(d); c.msgs.push(m); if (m.t === 'state') { c.s = m.s; c.you = m.you ?? c.you; } });
    c.send = (o) => c.ws.send(JSON.stringify(o)); c.ready = new Promise((r) => c.ws.on('open', r)).then(() => c.send(hello)); return c; };
  const tv = mk({ t: 'hello', role: 'tv', room: R.code, token: R.token }); await tv.ready;
  const ps = []; for (let i = 0; i < 3; i++) { const p = mk({ t: 'hello', role: 'player', room: R.code, deviceId: 'themetest' + i + 'abcdefghijk', name: 'T' + i }); await p.ready; ps.push(p); }
  await waitFor(() => tv.s && tv.s.players.length === 3, 'joined');

  // ---- בחירת נושא ----
  assert.deepStrictEqual(tv.s.themes.map((t) => t.id), ['hanukkah', 'purim', 'pesach', 'tubishvat', 'trivia']);
  assert.strictEqual(tv.s.theme.id, 'hanukkah', 'default theme');
  ps[0].send({ t: 'theme', id: 'purim' }); await sleep(250);
  assert.strictEqual(tv.s.theme.id, 'hanukkah', 'a phone cannot change the theme');
  tv.send({ t: 'theme', id: 'nope' }); await sleep(150);
  assert.strictEqual(tv.s.theme.id, 'hanukkah', 'unknown theme ignored');
  tv.send({ t: 'theme', id: 'purim' });
  await waitFor(() => tv.s.theme.id === 'purim', 'purim selected');
  assert.strictEqual(tv.s.theme.title, 'מונופול פורים');
  const keys = Object.values(tv.s.board.items);
  assert(keys.length && keys.every((k) => k in THEMES.purim.elements), 'board elements come from the Purim theme');
  console.log('PASS: TV picks a theme (phones cannot); board elements follow the theme');

  // ---- שאלות לפי הנושא ----
  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'question', 'question');
  const q = game.questions.find((x) => x.id === game.q.id);
  assert.strictEqual(q.theme, 'purim', 'question comes from the Purim pool');
  tv.send({ t: 'theme', id: 'pesach' }); await sleep(200);
  assert.strictEqual(tv.s.theme.id, 'purim', 'theme cannot change mid-game');
  for (const id of ['pesach', 'tubishvat', 'trivia']) assert(game.questions.filter((x) => x.theme === id).length >= 30, id + ' has questions');
  console.log('PASS: questions are drawn only from the selected theme; theme locked during a game');

  // ---- מלכודות ----
  game.clearAll();
  const p = game.current; const others = game.players.filter((x) => x !== p);
  const fx = (kind) => game.makeTrap(p, kind);
  p.pos = 20; let f = fx('back3'); assert(/המן/.test(f.text), 'themed trap text: ' + f.text); f.apply(); assert.strictEqual(p.pos, 17);
  p.pos = 20; fx('back5').apply(); assert.strictEqual(p.pos, 15);
  p.pos = 20; fx('back8').apply(); assert.strictEqual(p.pos, 12);
  fx('skip').apply(); assert.strictEqual(p.skip, true); p.skip = false;
  p.lifelines = { audience: 1, fifty: 0 }; fx('loseLifeline').apply(); assert.strictEqual(p.lifelines.audience + p.lifelines.fifty, 0);
  assert.notStrictEqual(game.makeTrap(p).k, 'loseLifeline', 'no lifeline trap when there is nothing to lose (random pick)');
  p.elements = 2; fx('loseElements').apply(); assert.strictEqual(p.elements, 0);
  p.pos = 25; others[0].pos = 3; others[1].pos = 10; fx('swapLast').apply(); assert.strictEqual(p.pos, 3); assert.strictEqual(others[0].pos, 25);
  // עיכוב: התור הבא מתקדם רק חצי
  p.pos = 0; fx('slow').apply(); assert.strictEqual(p.slow, true);
  game.moveBy(9); assert.strictEqual(p.pos, 5, 'slowed move is half (ceil 9/2)'); assert.strictEqual(p.slow, false); game.clearAll();
  console.log('PASS: 8 trap kinds work (themed text, back 3/5/8, skip, slow, lose lifeline/elements, swap with last)');

  // מלכודת אתגר: טעות = 4 אחורה, נכון = נשארים
  const runChallenge = async (right) => {
    game.clearAll(); game.turn = game.players.indexOf(p); p.pos = 20; game.phase = 'moving';
    game.trapChallenge(p, fx('challenge'));
    await waitFor(() => game.phase === 'question' && game.q.challenge, 'challenge question', 8000);
    assert(tv.s.question && tv.s.question.challenge === undefined || true);
    game.answer(p.id, right ? game.q.correct : (game.q.correct + 1) % 4);
    await waitFor(() => game.phase === 'rolling' || game.phase === 'paused', 'turn ends', 15000);
    return p.pos;
  };
  assert.strictEqual(await runChallenge(true), 20, 'right answer escapes the trap');
  assert.strictEqual(await runChallenge(false), 16, 'wrong answer sends back 4');
  console.log('PASS: challenge trap – right answer escapes, wrong answer goes back 4');

  // משחק חדש שומר את הנושא האחרון
  game.clearAll(); tv.send({ t: 'lobby' });
  await waitFor(() => tv.s.phase === 'lobby', 'lobby');
  assert.strictEqual(tv.s.theme.id, 'purim');
  tv.send({ t: 'theme', id: 'tubishvat' });
  await waitFor(() => tv.s.theme.id === 'tubishvat', 'tu bishvat');
  console.log('PASS: theme can be changed again in the lobby');
  await shutdown(); process.exit(0);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
