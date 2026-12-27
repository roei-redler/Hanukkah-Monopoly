// בדיקות לבאגים שתוקנו: שחזור אחרי הפעלה מחדש, מלכודת אתגר, משחק חדש ממסך ישן, תנועה ארוכה, פטור+עיכוב.
const assert = require('assert');
const { Game } = require('../src/game');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mkDb = (open = null) => { const saves = []; return { saves, loadQuestions: async () => Array.from({ length: 6 }, (_, i) => ({ id: i + 1, text: 'q' + i, options: ['a', 'b', 'c', 'd'], theme: 'hanukkah' })),
  loadLastOpenGame: async () => open, createGame: async () => 1, getPlayer: async () => null, saveGame: async (id, s) => { saves.push(JSON.parse(JSON.stringify(s))); }, upsertPlayer() {}, abandonGame() {}, finishGame() {}, logAnswer() {} }; };
const dev = (i) => 'regression-device-' + i;

(async () => {
  const db = mkDb(), g = new Game(db); await g.init();
  for (let i = 0; i < 3; i++) await g.join(dev(i), 'P' + i);
  await g.start(null); g.endTurn();
  assert.strictEqual(g.turn, 1);
  g.players[2].slow = true; g.persist();
  const saved = db.saves.at(-1); g.clearAll();

  const g2 = new Game(mkDb({ id: 1, state: saved })); await g2.init();
  assert.strictEqual(g2.phase, 'paused');
  await g2.join(dev(1), 'P1');
  assert.strictEqual(g2.current.deviceId, dev(1), 'the player whose turn it was keeps the turn after a server restart');
  assert.strictEqual(g2.byDevice(dev(2)).slow, true, 'the slow trap survives a restart');
  g2.clearAll();
  console.log('PASS: restart restores the same turn and the slow trap');

  g.beginTurn(true); g.askQuestion({ challenge: true });
  assert.strictEqual(g.view().question.challenge, true, 'screens know that this is a challenge question');
  g.clearAll();
  console.log('PASS: challenge flag reaches the TV and the phones');

  g.restart(null);
  assert.strictEqual(g.phase, 'question', 'restart is ignored in the middle of a game');
  g.finish(g.players[0]); g.restart(null);
  assert.strictEqual(g.phase, 'lobby');
  console.log('PASS: a stale screen cannot restart a running game');

  await g.start(null);
  const p = g.current; p.freePass = true; p.slow = true; g.dice = [3, 4]; g.clearAll(); g.askQuestion();
  assert(/ 4 משבצות/.test(g.effect.text), 'free pass text shows the real (halved) steps');
  g.clearAll(); p.pos = 0;
  g.players[1].pos = 90; g.turn = 1; g.runEffect('trap', { icon: 'x', text: 'x', apply: () => 90 });
  const t = g.timers.effect; clearTimeout(t.h); delete g.timers.effect; t.fn();
  assert(g.timers.move.left <= 6000, 'a long swap does not freeze the game');
  g.clearAll(); await sleep(10);
  console.log('PASS: free pass + slow text, long moves are capped');

  // קפיצה 5 קדימה מהפתעה: המשבצת שנוחתים עליה מופעלת
  const fire = (n) => { const x = g.timers[n]; clearTimeout(x.h); delete g.timers[n]; x.fn(); };
  const jump = (type, item) => {
    g.clearAll(); g.turn = 0; const q = g.current; q.pos = 10; q.collected = []; q.elements = 0;
    g.board.types[10] = 'surprise'; g.board.types[15] = type; delete g.board.items[15]; if (item) g.board.items[15] = item;
    g.phase = 'moving'; g.landed(); g.surprise(q.id, 2); fire('effect');
    assert.strictEqual(q.pos, 15); fire('move'); return q;
  };
  jump('trap'); assert.strictEqual(g.phase, 'roulette', 'a trap runs after the +5 jump');
  jump('surprise'); assert.strictEqual(g.phase, 'choose', 'a surprise runs after the +5 jump');
  jump('normal', 'candle'); assert(g.phase === 'effect' && g.effect.type === 'collect', 'an element is collected after the +5 jump');
  const q0 = jump('normal'); assert(g.phase === 'rolling' && g.current !== q0, 'a plain tile ends the turn');
  g.clearAll();
  console.log('PASS: landing after the +5 jump activates the tile');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
