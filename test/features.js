// גלגל הצלה "החלף שאלה" והשהיית משחק.
const assert = require('assert');
const WebSocket = require('ws');
delete process.env.DATABASE_URL; delete process.env.TV_KEY;
process.env.PORT = '0';
const { createDb } = require('../src/db');
const { main } = require('../src/server');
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
  const ps = []; for (let i = 0; i < 2; i++) { const p = mk({ t: 'hello', role: 'player', room: R.code, deviceId: 'featuretest' + i + 'abcdefghi', name: 'F' + i }); await p.ready; ps.push(p); }
  await waitFor(() => tv.s && tv.s.players.length === 2, 'joined');
  assert.deepStrictEqual(tv.s.players[0].lifelines, { audience: 1, fifty: 1, swap: 1 }, 'everyone starts with one of each of the 3 lifelines');
  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'question', 'question');
  game.board.types = game.board.types.map((t) => (t === 'trap' || t === 'surprise' ? 'normal' : t)); game.board.items = {};   // בלי נחיתות מקריות
  const cur = ps.find((p) => p.you === tv.s.turnPlayerId), other = ps.find((p) => p !== cur);

  // ---- החלף שאלה ----
  const q1 = game.q.id; await sleep(1200);
  const before = game.q.deadline;
  cur.send({ t: 'lifeline', type: 'swap' });
  await waitFor(() => tv.s.question.id !== q1, 'question swapped');
  assert(game.q.deadline > before, 'swapped question gets a fresh timer');
  assert.strictEqual(game.current.lifelines.swap, 0, 'swap lifeline consumed');
  assert.strictEqual(tv.s.question.used.swap, true);
  const q2 = game.q.id;
  game.current.lifelines.swap = 1; cur.send({ t: 'lifeline', type: 'swap' }); await sleep(250);
  assert.strictEqual(game.q.id, q2, 'only one swap per turn');
  assert.strictEqual(game.questions.find((x) => x.id === q2).theme, 'hanukkah', 'replacement comes from the same theme');
  other.send({ t: 'lifeline', type: 'swap' }); await sleep(200);
  assert.strictEqual(game.q.id, q2, 'only the player whose turn it is can swap');
  console.log('PASS: swap-question lifeline replaces the question once per turn with a fresh timer');

  // ---- השהיה ----
  ps[0].send({ t: 'pause' }); await sleep(200);
  assert.strictEqual(game.hold, undefined === game.hold ? undefined : false, 'a phone cannot pause');
  const dl = game.q.deadline;
  tv.send({ t: 'pause' });
  await waitFor(() => tv.s.onHold === true, 'paused');
  cur.send({ t: 'answer', i: game.q.correct }); await sleep(300);
  assert.strictEqual(game.phase, 'question', 'answers are ignored while paused');
  await sleep(1500);
  tv.send({ t: 'resume' });
  await waitFor(() => tv.s.onHold === false, 'resumed');
  assert(game.q.deadline - dl >= 1500, 'question deadline was pushed back by the pause length');
  cur.send({ t: 'answer', i: game.q.correct });
  await waitFor(() => game.phase === 'reveal', 'game continues after resume');
  // השהיה באמצע תנועה: הטיימרים לא רצים בזמן ההשהיה
  await waitFor(() => game.phase === 'moving', 'moving');
  tv.send({ t: 'pause' }); await waitFor(() => tv.s.onHold, 'paused while moving');
  await sleep(4000);
  assert.strictEqual(game.phase, 'moving', 'timers are frozen while paused');
  tv.send({ t: 'resume' });
  await waitFor(() => game.phase !== 'moving', 'timers run again after resume', 15000);
  // ---- רולטת מלכודות ----
  await waitFor(() => game.phase === 'rolling' || game.phase === 'question', 'next turn', 20000);
  game.clearAll(); const tp = game.current; tp.lifelines = { audience: 1, fifty: 1, swap: 1 };
  const trapAt = 20; game.board.types[trapAt] = 'trap'; tp.pos = trapAt;
  const posBefore = tp.pos; game.landed();
  await waitFor(() => tv.s.phase === 'roulette' && tv.s.roulette, 'roulette shown on TV');
  const r = tv.s.roulette;
  assert(r.options.length >= 6 && r.options[r.pick], 'wheel has all trap options and a chosen one');
  assert(r.options.every((o) => o.label && o.icon), 'every option has a label and icon');
  tv.send({ t: 'pause' }); await waitFor(() => tv.s.onHold, 'paused during roulette'); await sleep(1200);
  assert.strictEqual(game.phase, 'roulette', 'roulette frozen while paused');
  tv.send({ t: 'resume' });
  await waitFor(() => tv.s.roulette && tv.s.roulette.startedAt > r.startedAt, 'spin start shifted by the pause');
  await waitFor(() => game.phase !== 'roulette', 'roulette resolves', 12000);
  assert(game.phase === 'effect' || game.phase === 'question', 'after the roulette the chosen trap runs: ' + game.phase);
  if (game.phase === 'effect') assert.strictEqual(game.effect.icon, r.options[r.pick].icon, 'the trap shown matches where the wheel stopped');
  console.log('PASS: trap roulette – wheel of all trap options, server-chosen result, pause-aware, then the trap runs');
  tv.send({ t: 'lobby' }); await waitFor(() => tv.s.phase === 'lobby', 'lobby');
  assert.strictEqual(tv.s.onHold, false, 'returning to the lobby clears the pause');
  console.log('PASS: pause freezes timers and blocks actions; resume shifts deadlines; only the TV can pause');
  await shutdown(); process.exit(0);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
