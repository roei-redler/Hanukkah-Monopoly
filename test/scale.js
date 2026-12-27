// בדיקת עומס: 50 טלפונים + מסך משחק, כולם כלים נפרדים על הלוח, תור אחרי תור.
const assert = require('assert');
const WebSocket = require('ws');
delete process.env.DATABASE_URL;
process.env.PORT = '0';
const { createDb } = require('../src/db');
const { main } = require('../src/server');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(25); } throw new Error('timeout waiting for: ' + label); }

let R;   // החדר של הבדיקה
(async () => {
  const { boardLength } = require('../src/game');
  const lens = [1, 2, 4, 8, 12, 20, 30, 50].map(boardLength);
  assert(lens.every((l, i) => i === 0 || l <= lens[i - 1]), 'more players => shorter board: ' + lens);
  assert(boardLength(50) >= 10 && boardLength(1) <= 170, 'board length within limits');
  console.log('PASS: board length shrinks as players grow (' + lens.join(' > ') + ')');
  const db = await createDb();
  const { port, openRoom, shutdown } = await main(db);
  R = await openRoom(); const game = R.game;
  const mk = (role, i) => {
    const c = { s: null, you: null, errors: [], bytes: 0, lastAt: 0 };
    c.ws = new WebSocket(`ws://localhost:${port}/ws`);
    c.ws.on('message', (d) => { c.bytes += d.length; const m = JSON.parse(d); if (m.t === 'state') { c.s = m.s; c.you = m.you ?? c.you; c.myVote = m.myVote; c.lastAt = Date.now(); } if (m.t === 'error') c.errors.push(m.text); });
    c.send = (o) => c.ws.send(JSON.stringify(o));
    c.ready = new Promise((r) => c.ws.on('open', r)).then(() => {
      if (role === 'tv') c.send({ t: 'hello', role: 'tv', room: R.code, token: R.token });
      else c.send({ t: 'hello', role: 'player', room: R.code, deviceId: 'scaletest' + String(i).padStart(3, '0') + 'x'.repeat(10), fp: 'f' + i, name: 'שחקן-' + i });
    });
    return c;
  };

  const tv = mk('tv'); await tv.ready;
  const phones = Array.from({ length: 50 }, (_, i) => mk('player', i + 1));
  await Promise.all(phones.map((p) => p.ready));
  await waitFor(() => tv.s && tv.s.players.length === 50, '50 players joined');
  const colors = new Set(tv.s.players.map((p) => p.color));
  assert.strictEqual(colors.size, 50, 'every one of the 50 players has a distinct color');
  console.log('PASS: 50 players joined, all listed with distinct colors');

  const extra = mk('player', 51); await extra.ready;
  await waitFor(() => extra.errors.length, 'player 51 rejected');
  assert(/50/.test(extra.errors[0]), 'room is full at 50: ' + extra.errors[0]);
  extra.ws.close();
  console.log('PASS: player 51 is politely rejected');

  tv.send({ t: 'start' });
  await waitFor(() => tv.s.phase === 'rolling', 'game started');
  assert.strictEqual(tv.s.players.length, 50, 'all 50 are on the board');
  assert(tv.s.players.every((p) => p.pos === 0));
  const order = [];
  await waitFor(() => tv.s.phase === 'question', 'question');
  const cur = phones.find((p) => p.you === tv.s.turnPlayerId);
  assert(cur, 'the active player is one of the phones');

  // גלגל "שאל את הקהל": 49 מצביעים; ההצבעה נסגרת מוקדם כשכולם הצביעו
  const t0 = Date.now();
  cur.send({ t: 'lifeline', type: 'audience' });
  await waitFor(() => tv.s.question.audience.state === 'open', 'audience open');
  assert.strictEqual(tv.s.question.audience.eligible, 49);
  const voters = phones.filter((p) => p !== cur);
  voters.forEach((v, i) => v.send({ t: 'vote', i: i % 4 }));
  await waitFor(() => tv.s.question.audience.state === 'done', '49 votes close the poll early', 8000);
  const counts = tv.s.question.audience.counts;
  assert.strictEqual(counts.reduce((a, b) => a + b, 0), 49, 'all 49 votes counted');
  console.log(`PASS: 49 simultaneous votes counted in ${Date.now() - t0}ms`, counts.join('/'));

  // כל 51 המכשירים קיבלו מצב עדכני, ובזמן סביר
  game.board.types = game.board.types.map((t) => (t === 'trap' || t === 'surprise' ? 'normal' : t));   // בלי שאלת אתגר מקרית לשחקן שמתנתק
  cur.send({ t: 'answer', i: game.q.correct });
  await waitFor(() => tv.s.phase === 'reveal', 'reveal');
  await sleep(300);
  const fresh = phones.filter((p) => p.s && p.s.phase === 'reveal').length;
  assert(fresh >= 49, `phones in sync (${fresh}/50)`);
  const size = JSON.stringify(tv.s).length;
  console.log(`PASS: all phones synced; state payload ${(size / 1024).toFixed(1)}KB per update`);

  // תור הבא: חלק מהשחקנים מתנתקים – מדלגים עליהם
  await waitFor(() => tv.s.phase === 'rolling' || tv.s.phase === 'moving', 'moves on', 15000);
  phones.slice(0, 20).forEach((p) => p.ws.close());
  await waitFor(() => tv.s.players.filter((p) => !p.connected).length === 20, '20 disconnected');
  await waitFor(() => tv.s.phase === 'question' && tv.s.turnPlayerId, 'next question', 40000);
  const nowCur = tv.s.players.find((p) => p.id === tv.s.turnPlayerId);
  assert(nowCur.connected, 'turn order skips players who are offline');
  console.log('PASS: turn order skips 20 disconnected players');

  // הצטרפות מחדש של מי שהתנתק – אותו כלי, ללא כפילות
  const back = mk('player', 3); await back.ready;
  await waitFor(() => back.s, 'rejoined');
  assert.strictEqual(tv.s.players.length, 50, 'rejoin does not add a 51st pawn');
  console.log('PASS: reconnect keeps the same pawn');

  const memMB = Math.round(process.memoryUsage().rss / 1048576);
  console.log(`server+50 clients RSS ~${memMB}MB`);
  await shutdown(); process.exit(0);
})().catch((e) => { console.error('FAIL:', e); process.exit(1); });
