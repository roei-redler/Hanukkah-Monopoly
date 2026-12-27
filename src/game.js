// מנוע המשחק – מקור האמת היחיד למצב המשחק. כל הלוגיקה בצד השרת.
const crypto = require('crypto');
const { THEMES, DEFAULT_THEME, themeOf, themeList } = require('./themes');

// תחום ודרגת קושי לפי נושא+נוסח השאלה (רק לשאלות שיש להן, כמו טריוויה)
const META = new Map(Object.entries(require('./questions')).flatMap(([th, list]) => list.filter((q) => q[2]).map((q) => [th + '|' + q[0], q[2]])));
const MAX_PLAYERS = 50;               // עד 50 שחקנים, כל אחד כלי נפרד על הלוח
const MAX_LIFELINES = 4;               // סך גלגלי ההצלה המקסימלי לשחקן
const ELEMENTS_FOR_REWARD = 3;
const GAME_MINUTES = Number(process.env.GAME_MINUTES || 40);          // משך משחק רצוי (דקות)
const AVG_ANSWER_SEC = Number(process.env.AVG_ANSWER_SEC || 15);      // זמן תשובה ממוצע שעליו מכוילת הלוח (מתוך 30 שניות)
const COLORS = ['#2f6bff', '#ff4d4d', '#2ecc71', '#ffc933', '#a855f7', '#ff8a3d', '#14b8a6', '#ff6fb5'];
// צבע ייחודי לכל אחד מ-50 הכלים: 8 הראשונים קבועים, ושאר הצבעים נבחרים אוטומטית כך שכל צבע
// יהיה הכי רחוק שאפשר מהצבעים שכבר נבחרו (דגימת "הנקודה הרחוקה ביותר").
const hex2rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function hsl2hex(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
}
const PALETTE = (() => {
  const cand = [];
  for (let h = 0; h < 360; h += 8) for (const s of [0.55, 0.8, 1]) for (const l of [0.36, 0.48, 0.6, 0.72]) cand.push(hsl2hex(h, s, l));
  const out = COLORS.slice();
  const dist = (x, y) => { const p = hex2rgb(x), q = hex2rgb(y); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  while (out.length < 60) {
    let best = null, bestD = -1;
    for (const c of cand) { let d = 1e9; for (const o of out) d = Math.min(d, dist(c, o)); if (d > bestD) { bestD = d; best = c; } }
    out.push(best);
  }
  return out;
})();
const colorFor = (i) => PALETTE[i % PALETTE.length];

const ELEMENTS = {
  menorah: { icon: 'fa-menorah', name: 'חנוכייה' },
  candle: { icon: 'fa-fire-flame-curved', name: 'נר' },
  dreidel: { icon: 'fa-dharmachakra', name: 'סביבון' },
  donut: { icon: 'fa-cookie', name: 'סופגנייה' },
  latke: { icon: 'fa-bread-slice', name: 'לביבה' },
  oil: { icon: 'fa-oil-can', name: 'פך שמן' }
};
// ELEMENTS נשאר לתאימות (אלמנטי חנוכה); בפועל האלמנטים נלקחים מהנושא הפעיל (src/themes.js)

const T = {
  ROLL: 3800,
  ANSWER: 30000,
  AUDIENCE: 15000,
  CHOOSE: 25000,
  REVEAL: 3800,
  STEP: 420,
  AFTER_MOVE: 700,
  MAX_MOVE: 5040,        // תנועה ארוכה (החלפת מקומות) לא נמשכת יותר מ-12 צעדים; המסך מזיז את הכלי מהר יותר
  EFFECT: 3600,
  ROULETTE_SPIN: 4600,   // הרולטה: מתחילה לאט, מאיצה ונעצרת בבת אחת
  ROULETTE: 6200         // סיבוב + הצגת המלכודת שנבחרה
};

const rnd = (n) => crypto.randomInt(n);
const pick = (arr) => arr[rnd(arr.length)];
function shuffle(a) {
  const r = a.slice();
  for (let i = r.length - 1; i > 0; i--) { const j = rnd(i + 1); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}
const moveMs = (dist) => Math.min(T.MAX_MOVE, dist * T.STEP);
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f<>\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\p{Extended_Pictographic}️‍]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);

// אורך הלוח תלוי במספר השחקנים כדי שהמשחק יימשך בערך GAME_MINUTES דקות
// (כויל בסימולציה: ~תור של 24 שניות, 70% תשובות נכונות, מנצח ראשון).
// הטבלה כוילה בסימולציה (Monte Carlo): 70% תשובות נכונות, תשובה ממוצעת של 15 שניות, מנצח = הראשון שמגיע לסוף.
// עם הרבה שחקנים הלוח קצר (כל אחד מקבל מעט תורות), ועם מעט שחקנים – ארוך. בין הנקודות מבצעים אינטרפולציה.
const BOARD_TABLE = [[1, 170], [2, 170], [3, 162], [4, 126], [5, 106], [6, 91], [8, 73], [10, 62], [15, 47], [20, 38], [30, 30], [40, 25], [50, 22], [60, 20]];
function boardLength(players) {
  const n = Math.max(1, Math.min(60, players));
  let base = BOARD_TABLE[BOARD_TABLE.length - 1][1];
  for (let i = 1; i < BOARD_TABLE.length; i++) {
    const [n0, l0] = BOARD_TABLE[i - 1], [n1, l1] = BOARD_TABLE[i];
    if (n <= n1) { base = l0 + (l1 - l0) * ((n - n0) / (n1 - n0)); break; }
  }
  // התאמה אם שינו את משך המשחק הרצוי או את זמן התשובה הממוצע (תור ≈ 7.6 שניות קבועות + זמן תשובה + ~3 שניות תנועה)
  const turn = (a) => 10.6 + a;
  const len = Math.round(base * (GAME_MINUTES / 40) * (turn(15) / turn(AVG_ANSWER_SEC)));
  return Math.max(10, Math.min(170, len));
}

let boardSeq = 0;
function buildBoard(players, themeId = DEFAULT_THEME) {
  const ELEMENT_KEYS = Object.keys(themeOf(themeId).elements);
  const len = boardLength(players);
  const types = Array(len).fill('normal');
  types[0] = 'start'; types[len - 1] = 'finish';
  // מלכודות והפתעות – אקראי, לא צמודות ולא בתחילת/סוף הלוח
  const special = [];
  for (let i = 4; i < len - 3; i++) {
    if (special.length && i - special[special.length - 1] < 3) continue;
    const x = Math.random();
    if (x < 0.13) { types[i] = 'trap'; special.push(i); }
    else if (x < 0.27) { types[i] = 'surprise'; special.push(i); }
  }
  // אלמנטים של חנוכה על חלק מהמשבצות הרגילות
  const items = {};
  for (let i = 1; i < len - 1; i++) if (types[i] === 'normal' && Math.random() < 0.32) items[i] = pick(ELEMENT_KEYS);
  return { id: ++boardSeq, len, types, items };
}
const typeChars = { start: 's', normal: 'n', trap: 't', surprise: 'u', finish: 'f' };

const TRAP_LABEL = { back3: '3 אחורה', back5: '5 אחורה', back8: '8 אחורה', skip: 'דילוג על תור', slow: 'חצי צעדים', loseLifeline: 'איבוד גלגל הצלה', loseElements: 'איבוד אלמנטים', swapLast: 'החלפה עם האחרון', challenge: 'מלכודת אתגר' };
const LIFELINES = ['audience', 'fifty', 'swap'];
const LL_NAME = { audience: 'שאל את הקהל', fifty: '50:50', swap: 'החלף שאלה' };
const freshLifelines = () => ({ audience: 1, fifty: 1, swap: 1 });
const lifelineTotal = (p) => LIFELINES.reduce((t, k) => t + (p.lifelines[k] | 0), 0);
const resetPlayer = (p) => { p.slow = false; p.correct = 0; p.wrong = 0; p.pos = 0; p.skip = false; p.freePass = false; p.elements = 0; p.collected = []; p.lifelines = freshLifelines(); };

class Game {
  constructor(db, hooks = {}) {
    this.db = db;
    this.hooks = hooks;           // { onChange(), onToast(playerId, text), onAlert(playerId, kind, text) }
    this.timers = {};
    this.questions = [];
    this.used = new Set();
    this.players = [];
    this.nextPid = 1;
    this.turn = 0;
    this.phase = 'lobby';
    this.rollId = 0;
    this.bannerId = 0;
    this.banner = null;
    this.dice = null;
    this.q = null;
    this.effect = null;
    this.extraTurn = false;
    this.winnerId = null;
    this.gameId = null;
    this.version = 0;
    this.dir = 1;
    this.choice = null;
    this.startedAt = null;
    this.theme = DEFAULT_THEME;    // נושא המשחק (חג/מועד) – נבחר במסך הפתיחה
    this.board = buildBoard(4, this.theme);
  }

  get len() { return this.board.len; }

  async init() {
    this.questions = await this.db.loadQuestions();
    if (this.questions.length < 4) console.warn('[game] מעט מאוד שאלות במסד!');
    const open = await this.db.loadLastOpenGame();
    if (open && open.state && Array.isArray(open.state.players) && open.state.players.length && open.state.board) {
      const s = open.state;
      this.gameId = open.id;
      this.board = { ...s.board, id: ++boardSeq };
      this.players = s.players.map((p) => ({
        ...p, id: this.nextPid++, connected: false,
        lifelines: { audience: p.lifelines.audience | 0, fifty: p.lifelines.fifty | 0, swap: p.lifelines.swap | 0 },
        collected: p.collected || [], elements: p.elements | 0, correct: p.correct | 0, wrong: p.wrong | 0
      }));
      this.turn = Math.min(s.turn || 0, this.players.length - 1);
      this.used = new Set(s.used || []);
      this.dir = s.dir === -1 ? -1 : 1;
      this.theme = THEMES[s.theme] ? s.theme : DEFAULT_THEME;
      this.startedAt = s.startedAt || Date.now();
      this.phase = 'paused';
      this.resumeTurn = true;        // ממשיכים עם השחקן שתורו היה, ולא עם הבא אחריו
      console.log(`[game] שוחזר משחק #${open.id} עם ${this.players.length} שחקנים`);
    }
  }

  // ---------- timers ----------
  setTimer(name, ms, fn) {
    this.clearTimer(name);
    const t = { fn, due: Date.now() + ms, left: ms, h: null };
    if (!this.hold) t.h = setTimeout(() => { delete this.timers[name]; fn(); }, ms);   // בזמן השהיה – רק נשמר, יופעל בהמשך
    this.timers[name] = t;
  }
  clearTimer(name) { const t = this.timers[name]; if (t) { clearTimeout(t.h); delete this.timers[name]; } }

  // השהיה/המשך (רק ממסך המשחק): כל הטיימרים קופאים, וכל המועדים (שעון שאלה, הצבעה, בחירת הפתעה) נדחים בזמן ההשהיה
  pause() {
    if (this.hold || !['rolling', 'question', 'reveal', 'moving', 'effect', 'choose', 'roulette'].includes(this.phase)) return;
    const now = Date.now();
    this.hold = true; this.holdAt = now;
    Object.values(this.timers).forEach((t) => { clearTimeout(t.h); t.h = null; t.left = Math.max(0, t.due - now); });
    this.say('המשחק מושהה', 'info');
    this.changed();
  }
  resume() {
    if (!this.hold) return;
    const now = Date.now(), dt = now - this.holdAt;
    this.hold = false; this.holdAt = null;
    for (const [name, t] of Object.entries(this.timers)) { t.due = now + t.left; t.h = setTimeout(() => { delete this.timers[name]; t.fn(); }, t.left); }
    if (this.q) { if (this.q.deadline) this.q.deadline += dt; if (this.q.audience && this.q.audience.endsAt) this.q.audience.endsAt += dt; }
    if (this.choice && this.choice.deadline) this.choice.deadline += dt;
    if (this.roulette) this.roulette.startedAt += dt;
    this.say('המשחק ממשיך!', 'good');
    this.changed();
  }
  clearAll() { Object.keys(this.timers).forEach((n) => this.clearTimer(n)); }
  changed() { this.version++; this.hooks.onChange && this.hooks.onChange(); }
  say(text, kind = 'info') { this.banner = { id: ++this.bannerId, text, kind }; }
  toast(pid, text) { this.hooks.onToast && this.hooks.onToast(pid, text); }
  alert(pid, kind, text) { this.hooks.onAlert && this.hooks.onAlert(pid, kind, text); }

  // ---------- players ----------
  byDevice(deviceId) { return this.players.find((p) => p.deviceId === deviceId); }
  byId(id) { return this.players.find((p) => p.id === id); }
  get current() { return this.players[this.turn]; }
  get hostId() { const h = this.players.find((p) => p.connected) || this.players[0]; return h && h.id; }

  async join(deviceId, name) {
    if (this.banned && this.banned.has(deviceId)) return { error: 'הוסרת מהמשחק על ידי המסך הראשי' };
    let p = this.byDevice(deviceId);
    if (p) {
      p.connected = true;
    } else {
      if (this.players.length >= MAX_PLAYERS && (this.phase === 'lobby' || this.phase === 'finished')) {
        // מלא – מפנים שחקן מנותק מהלובי (לא נוגעים במשחק פעיל)
        const gone = this.players.find((x) => !x.connected);
        if (gone) this.players = this.players.filter((x) => x !== gone);
      }
      if (this.players.length >= MAX_PLAYERS) return { error: `המשחק מלא (עד ${MAX_PLAYERS} שחקנים)` };
      const used = new Set(this.players.map((x) => x.color));
      let color = null;
      for (let i = 0; i < MAX_PLAYERS + 8 && !color; i++) { const c = colorFor(i); if (!used.has(c)) color = c; }
      const given = cleanName(name);
      p = { id: this.nextPid++, deviceId, name: given || `שחקן ${this.players.length + 1}`, color, connected: true };
      resetPlayer(p);
      this.players.push(p);   // נוסף מיד (בלי await) – כך שני חיבורים מאותו מכשיר לא יוצרים כפילות
      if (!given) this.db.getPlayer(deviceId).then((stored) => { if (stored && stored.name && /^שחקן \d+$/.test(p.name)) { p.name = cleanName(stored.name) || p.name; this.changed(); } });
    }
    if (this.phase === 'paused') { const keep = !!this.resumeTurn; this.resumeTurn = false; this.beginTurn(keep); }
    this.changed();
    return { player: p };
  }

  setConnected(deviceId, connected) {
    const p = this.byDevice(deviceId);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    if (this.phase === 'question' && this.q.audience.state === 'open') this.maybeCloseAudience();
    this.changed();
  }

  rename(deviceId, name) {
    const p = this.byDevice(deviceId); const n = cleanName(name);
    if (!p || !n) return;
    p.name = n;
    this.db.upsertPlayer(p.deviceId, p.fingerprint || null, n, p.ua || '');
    this.changed();
  }

  // ---------- game flow ----------
  async start(byPlayerId) {
    if (this.phase !== 'lobby' || this.starting) return;
    if (byPlayerId && byPlayerId !== this.hostId) return;
    this.players = this.players.filter((p) => p.connected);
    if (!this.players.length) return;
    this.players.forEach(resetPlayer);
    this.board = buildBoard(this.players.length, this.theme);   // אורך הלוח לפי מספר השחקנים
    this.used = new Set(); this.winnerId = null; this.extraTurn = false; this.dir = 1;
    this.startedAt = Date.now();
    this.starting = true;
    try { this.gameId = await this.db.createGame(); } finally { this.starting = false; }
    this.say(`המשחק מתחיל! ${this.len - 1} משבצות עד הניצחון – בהצלחה`, 'good');
    this.turn = -1;
    this.advanceTurnIndex();
    this.beginTurn(true);
  }

  advanceTurnIndex() { const n = this.players.length; this.turn = (this.turn + this.dir + n) % n; }

  beginTurn(keepIndex = false) {
    this.clearAll();
    this.q = null; this.effect = null; this.dice = null; this.choice = null; this.roulette = null;
    if (!keepIndex && !this.extraTurn) this.advanceTurnIndex();
    this.extraTurn = false;
    let tries = 0;
    while (tries++ <= this.players.length * 2) {
      const p = this.current;
      if (p.connected && p.skip) {
        p.skip = false;
        this.say(`${p.name} מדלג/ת על התור הזה`, 'bad');
        this.advanceTurnIndex();
        continue;
      }
      if (!p.connected) { this.advanceTurnIndex(); continue; }
      break;
    }
    const p = this.current;
    if (!p || !p.connected) { this.phase = 'paused'; this.say('ממתינים לשחקנים שיתחברו…'); this.persist(); this.changed(); return; }

    this.dice = [1 + rnd(6), 1 + rnd(6)];
    this.rollId++;
    this.phase = 'rolling';
    this.say(`התור של ${p.name} – הקוביות נזרקות!`);
    this.persist();
    this.changed();
    this.setTimer('roll', T.ROLL, () => this.askQuestion());
  }

  persist() {
    if (!this.gameId) return;
    this.db.saveGame(this.gameId, {
      board: { len: this.board.len, types: this.board.types, items: this.board.items },
      players: this.players.map(({ deviceId, name, color, pos, skip, slow, lifelines, freePass, elements, collected, correct, wrong }) =>
        ({ deviceId, name, color, pos, skip, slow: !!slow, lifelines, freePass, elements, collected, correct, wrong })),
      turn: this.turn, used: [...this.used], dir: this.dir, startedAt: this.startedAt, theme: this.theme
    });
  }

  askQuestion(opts = {}) {
    const cp = this.current;
    if (cp.freePass && !opts.challenge) {
      cp.freePass = false;
      const steps = this.dice[0] + this.dice[1], real = cp.slow ? Math.ceil(steps / 2) : steps;
      this.effect = { type: 'surprise', icon: 'fa-ticket', text: `${cp.name} פטור/ה משאלה בתור הזה – מתקדם/ת ${real} משבצות${cp.slow ? ' (חצי – מעוכב/ת)' : ''}!` };
      this.phase = 'effect';
      this.say(this.effect.text, 'good');
      this.changed();
      return this.setTimer('effect', 3000, () => this.moveBy(steps));
    }
    if (!this.questions.length) { this.say('אין שאלות במסד!', 'bad'); return this.endTurn(); }
    const { id, meta, text, options, correct } = this.pickQuestion();
    this.q = {
      id, meta, text, options, correct, hidden: [], chosen: null, revealed: false,
      deadline: Date.now() + T.ANSWER, pausedRemaining: null,
      audience: { state: 'none', votes: {}, counts: null, endsAt: 0 },
      used: { audience: false, fifty: false, swap: false }, challenge: !!opts.challenge
    };
    this.phase = 'question';
    this.say(opts.challenge ? `מלכודת אתגר! ${cp.name}, ענו נכון כדי להינצל` : `${cp.name}, ענו על השאלה כדי להתקדם!`);
    this.setTimer('answer', T.ANSWER, () => this.resolveAnswer(-1));
    this.changed();
  }

  // בוחר שאלה מהנושא הפעיל שעוד לא נשאלה (אם יש פחות מ-4 בנושא – מכל המאגר). except – לא להחזיר את השאלה הזו
  pickQuestion(except) {
    let all = this.questions.filter((x) => (x.theme || DEFAULT_THEME) === this.theme);
    if (all.length < 4) all = this.questions;
    let pool = all.filter((x) => !this.used.has(x.id) && x.id !== except);
    if (!pool.length) { all.forEach((x) => this.used.delete(x.id)); pool = all.filter((x) => x.id !== except); if (!pool.length) pool = all; }
    const base = pick(pool);
    this.used.add(base.id);
    const order = shuffle([0, 1, 2, 3].slice(0, base.options.length));
    return { id: base.id, meta: META.get((base.theme || DEFAULT_THEME) + '|' + base.text) || null, text: base.text, options: order.map((i) => base.options[i]), correct: order.indexOf(0) };
  }

  useLifeline(playerId, type) {
    if (this.hold) return;
    const p = this.byId(playerId);
    if (this.phase !== 'question' || !p || p !== this.current) return;
    const q = this.q;
    if (q.audience.state === 'open') return this.toast(p.id, 'ההצבעה כבר פתוחה');
    if (!(p.lifelines[type] > 0)) return this.toast(p.id, 'אין לך עוד גלגל הצלה מהסוג הזה');
    if (q.used[type]) return this.toast(p.id, 'כבר השתמשת בגלגל הזה בשאלה הזו');
    if (type === 'audience') {
      const voters = this.players.filter((x) => x !== p && x.connected);
      if (!voters.length) return this.toast(p.id, 'אין שחקנים אחרים שיכולים להצביע');
      p.lifelines.audience--; q.used.audience = true;
      q.audience = { state: 'open', votes: {}, counts: null, endsAt: Date.now() + T.AUDIENCE };
      q.pausedRemaining = Math.max(0, q.deadline - Date.now());
      q.deadline = null;
      this.clearTimer('answer');
      this.setTimer('audience', T.AUDIENCE, () => this.closeAudience());
      this.say(`${p.name} ביקש/ה עזרה מהקהל – כולם מצביעים!`, 'info');
    } else if (type === 'swap') {
      // שאלה חדשה במקום הנוכחית, עם זמן מלא. אפשר להחליף פעם אחת בתור.
      p.lifelines.swap--;
      const nq = this.pickQuestion(q.id);
      this.q = { ...nq, hidden: [], chosen: null, revealed: false, deadline: Date.now() + T.ANSWER, pausedRemaining: null,
        audience: { state: 'none', votes: {}, counts: null, endsAt: 0 }, used: { audience: false, fifty: false, swap: true }, challenge: q.challenge };
      this.clearTimer('answer');
      this.setTimer('answer', T.ANSWER, () => this.resolveAnswer(-1));
      this.say(`${p.name} החליף/ה את השאלה – הנה שאלה חדשה!`, 'info');
    } else {
      p.lifelines.fifty--; q.used.fifty = true;
      const wrong = q.options.map((_, i) => i).filter((i) => i !== q.correct && !q.hidden.includes(i));
      q.hidden = q.hidden.concat(shuffle(wrong).slice(0, 2));
      this.say(`${p.name} השתמש/ה ב-50:50 – נשארו שתי תשובות!`, 'info');
    }
    this.changed();
  }

  vote(playerId, idx) {
    if (this.hold) return;
    const p = this.byId(playerId);
    if (this.phase !== 'question' || !p || p === this.current) return;
    const a = this.q.audience;
    if (a.state !== 'open' || !Number.isInteger(idx) || idx < 0 || idx >= this.q.options.length) return;
    if (this.q.hidden.includes(idx)) return;
    a.votes[p.id] = idx;
    this.maybeCloseAudience();
    this.changed();
  }

  maybeCloseAudience() {
    const voters = this.players.filter((x) => x !== this.current && x.connected);
    if (voters.every((x) => this.q.audience.votes[x.id] !== undefined)) {
      this.setTimer('audience', 900, () => this.closeAudience());
    }
  }

  closeAudience() {
    const q = this.q;
    if (this.phase !== 'question' || q.audience.state !== 'open') return;
    this.clearTimer('audience');
    const counts = q.options.map(() => 0);
    Object.values(q.audience.votes).forEach((i) => { counts[i]++; });
    q.audience.state = 'done'; q.audience.counts = counts;
    const remaining = Math.max(q.pausedRemaining || 0, 15000);
    q.deadline = Date.now() + remaining;
    this.setTimer('answer', remaining, () => this.resolveAnswer(-1));
    this.say('הקהל הצביע! הנה התוצאות', 'info');
    this.changed();
  }

  answer(playerId, idx) {
    if (this.hold) return;
    const p = this.byId(playerId);
    if (this.phase !== 'question' || !p || p !== this.current) return;
    if (this.q.audience.state === 'open') return;
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.q.options.length || this.q.hidden.includes(idx)) return;
    this.resolveAnswer(idx);
  }

  resolveAnswer(idx) {
    const q = this.q, p = this.current;
    this.clearTimer('answer'); this.clearTimer('audience');
    q.chosen = idx; q.revealed = true; q.deadline = null;
    const ok = idx === q.correct;
    if (ok) p.correct++; else p.wrong++;
    this.phase = 'reveal';
    const steps = this.dice[0] + this.dice[1];
    if (q.challenge) {
      this.say(ok ? `ניצלת! ${p.name} השתחרר/ה מהמלכודת ונשאר/ת במקום` : `לא הצלחת להינצל – ${p.name} חוזר/ת 4 משבצות. התשובה: ${q.options[q.correct]}`, ok ? 'good' : 'bad');
      if (!ok) this.alert(p.id, 'skip', 'לא הצלחת להינצל מהמלכודת – 4 משבצות אחורה');
    }
    else if (idx === -1) this.say(`נגמר הזמן! התשובה הנכונה: ${q.options[q.correct]}`, 'bad');
    else if (ok) this.say(`נכון! ${p.name} מתקדם/ת ${p.slow ? Math.ceil(steps / 2) + ' משבצות (חצי – מעוכב/ת)' : steps + ' משבצות'}`, 'good');
    else this.say(`לא נכון… התשובה הנכונה: ${q.options[q.correct]}`, 'bad');
    this.db.logAnswer(this.gameId, p.deviceId, q.id, idx, ok, q.used);
    this.changed();
    if (q.challenge) {
      return this.setTimer('reveal', T.REVEAL, () => {
        if (ok) return this.endTurn();
        const dist = this.moveTo(p, p.pos - 4);
        this.phase = 'moving'; this.changed();
        this.setTimer('move', moveMs(dist) + T.AFTER_MOVE, () => this.endTurn());
      });
    }
    this.setTimer('reveal', T.REVEAL, () => (ok ? this.moveBy(steps) : this.endTurn()));
  }

  moveTo(p, target) {
    const from = p.pos;
    p.pos = Math.max(0, Math.min(this.len - 1, target));
    return Math.abs(p.pos - from);
  }

  moveBy(steps) {
    const p = this.current;
    if (p.slow) { steps = Math.ceil(steps / 2); p.slow = false; }   // מלכודת "עיכוב": מתקדמים רק חצי
    const dist = this.moveTo(p, p.pos + steps);
    this.phase = 'moving';
    this.changed();
    this.setTimer('move', moveMs(dist) + T.AFTER_MOVE, () => this.landed());
  }

  landed() {
    const p = this.current;
    if (p.pos >= this.len - 1) return this.finish(p);
    const type = this.board.types[p.pos];
    if (type === 'surprise') return this.offerSurprise();
    if (type === 'trap') {
      return this.spinRoulette(p, this.makeTrap(p));
    }
    const item = this.board.items[p.pos];
    if (item && !p.collected.includes(p.pos)) return this.collect(p, item);
    this.endTurn();
  }

  // ---- אלמנטים של הנושא: 3 אלמנטים = גלגל הצלה חדש ----
  collect(p, key) {
    const el = themeOf(this.theme).elements[key] || ELEMENTS[key] || { name: 'אלמנט', icon: 'fa-star' };
    const n = p.elements + 1;
    let text = `${p.name} אסף/ה ${el.name}! (${Math.min(n, ELEMENTS_FOR_REWARD)}/${ELEMENTS_FOR_REWARD})`;
    let reward = null;
    if (n >= ELEMENTS_FOR_REWARD) {
      if (lifelineTotal(p) >= MAX_LIFELINES) text += ` – ${p.name} כבר מחזיק/ה ${MAX_LIFELINES} גלגלי הצלה, אין מקום לעוד`;
      else { reward = pick(LIFELINES); text += ` – גלגל הצלה חדש: ${LL_NAME[reward]}!`; }
    }
    this.runEffect('collect', {
      icon: el.icon, text,
      apply: () => {
        p.collected.push(p.pos);
        p.elements = n >= ELEMENTS_FOR_REWARD ? 0 : n;
        if (reward) {
          p.lifelines[reward] = (p.lifelines[reward] | 0) + 1;
          this.alert(p.id, 'surprise', `קיבלת גלגל הצלה חדש: ${LL_NAME[reward]}!`);
        }
        return 0;
      }
    });
  }

  // ---- הפתעה: השחקן בוחר בטלפון מה לממש ----
  offerSurprise() {
    const p = this.current;
    const others = this.players.filter((x) => x !== p);
    this.phase = 'choose';
    this.choice = { deadline: Date.now() + T.CHOOSE, targets: others.map((x) => x.id), canReverse: this.players.length > 1 };
    this.effect = null;
    this.say(`${p.name} נחת/ה על הפתעה ובוחר/ת מה לעשות!`, 'good');
    this.alert(p.id, 'surprise', 'נחתת על הפתעה! בחר/י מה לממש');
    this.setTimer('choose', T.CHOOSE, () => {
      const opts = [2, 3];
      if (this.choice.targets.length) opts.push(1);
      if (this.choice.canReverse) opts.push(4);
      const opt = pick(opts);
      this.surprise(p.id, opt, opt === 1 ? pick(this.choice.targets) : null, true);
    });
    this.changed();
  }

  surprise(playerId, opt, targetId, auto = false) {
    if (this.hold && !auto) return;
    const p = this.current;
    if (this.phase !== 'choose' || !p || p.id !== playerId) return;
    let fx;
    const pre = auto ? 'הזמן נגמר – נבחר אוטומטית: ' : '';
    if (opt === 1) {
      const t = this.byId(targetId);
      if (!t || t === p) return;
      fx = { icon: 'fa-road-barrier', text: `${pre}${p.name} שם/ה מכשול ל${t.name} – התור הבא של ${t.name} ידולג!`,
        apply: () => { t.skip = true; this.alert(t.id, 'skip', `${p.name} שם/ה לך מכשול! התור הבא שלך ידולג`); return 0; } };
    } else if (opt === 2) {
      fx = { icon: 'fa-rocket', text: `${pre}${p.name} קופץ/ת 5 משבצות קדימה!`, land: true, apply: () => this.moveTo(p, p.pos + 5) };
    } else if (opt === 3) {
      fx = { icon: 'fa-ticket', text: `${pre}${p.name} קיבל/ה פטור משאלה בתור הבא!`, apply: () => { p.freePass = true; return 0; } };
    } else if (opt === 4) {
      if (this.players.length < 2) return;
      fx = { icon: 'fa-repeat', text: `${pre}${p.name} הופך/ת את סדר התורות! (בלי תור נוסף)`, apply: () => { this.dir = -this.dir; return 0; } };
    } else return;
    this.clearTimer('choose');
    this.choice = null;
    this.runEffect('surprise', fx);
  }

  runEffect(type, fx) {
    const p = this.current;
    this.effect = { type, icon: fx.icon, text: fx.text };
    this.phase = 'effect';
    this.say(fx.text, type === 'trap' ? 'bad' : 'good');
    this.changed();
    this.setTimer('effect', T.EFFECT, () => {
      const dist = fx.apply();
      this.phase = 'moving';
      this.changed();
      this.setTimer('move', moveMs(dist) + (dist ? T.AFTER_MOVE : 300), () => {
        if (p.pos >= this.len - 1) return this.finish(p);
        if (fx.land) return this.landed();   // קפיצה קדימה: המשבצת שנחתו עליה פועלת כמו בנחיתה רגילה (מלכודת, הפתעה, אלמנט)
        this.endTurn();
      });
    });
  }

  // מלכודות: 9 סוגים שונים (בחירה משוקללת), הנוסח לפי הנושא (src/themes.js).
  // forced – לבדיקות בלבד.
  makeTrap(p, forced) {
    const T8 = themeOf(this.theme).traps;
    const txt = (k) => T8[k].replace(/\{n\}/g, p.name);
    const sad = (msg) => this.alert(p.id, 'skip', msg);
    const behind = this.players.filter((x) => x !== p && x.pos < p.pos);
    const last = behind.sort((x, y) => x.pos - y.pos)[0];
    const all = [
      { k: 'back3', w: 14, icon: 'fa-arrow-rotate-left', apply: () => { sad('3 משבצות אחורה'); return this.moveTo(p, p.pos - 3); } },
      { k: 'back5', w: 10, icon: 'fa-person-falling', apply: () => { sad('5 משבצות אחורה'); return this.moveTo(p, p.pos - 5); } },
      { k: 'back8', w: 4, icon: 'fa-angles-down', apply: () => { sad('8 משבצות אחורה!'); return this.moveTo(p, p.pos - 8); } },
      { k: 'skip', w: 12, icon: 'fa-hand', apply: () => { p.skip = true; sad('התור הבא שלך ידולג'); return 0; } },
      { k: 'slow', w: 12, icon: 'fa-hourglass-half', apply: () => { p.slow = true; sad('בתור הבא תתקדם/י רק חצי מהקוביות'); return 0; } },
      { k: 'loseLifeline', w: 10, ok: lifelineTotal(p) > 0, icon: 'fa-hand-back-fist', apply: () => {
        const opts = LIFELINES.filter((t) => p.lifelines[t] > 0); const t = pick(opts); p.lifelines[t]--;
        sad(`איבדת גלגל הצלה: ${LL_NAME[t]}`); return 0; } },
      { k: 'loseElements', w: 8, ok: p.elements > 0, icon: 'fa-wind', apply: () => { p.elements = 0; sad('איבדת את האלמנטים שאספת'); return 0; } },
      { k: 'swapLast', w: 8, ok: !!last && last.pos < p.pos - 1, icon: 'fa-arrows-rotate', apply: () => {
        const a = p.pos, b2 = last.pos; p.pos = b2; last.pos = a;
        sad(`החלפת מקום עם ${last.name}`); this.alert(last.id, 'surprise', `מזל! החלפת מקום עם ${p.name} וקפצת קדימה`); return Math.abs(a - b2); } },
      { k: 'challenge', w: 22, icon: 'fa-skull-crossbones', challenge: true }
    ].filter((x) => x.ok !== false);
    let fx;
    if (forced) fx = all.find((x) => x.k === forced) || all[0];
    else { const tot = all.reduce((t, x) => t + x.w, 0); let r = Math.random() * tot; fx = all.find((x) => (r -= x.w) < 0) || all[0]; }
    return { ...fx, text: txt(fx.k), options: all.map((x) => ({ k: x.k, icon: x.icon, label: TRAP_LABEL[x.k] })) };
  }

  // רולטת מלכודות: השרת בוחר מראש (רנדומלי משוקלל) והמסך הגדול מסובב את הגלגל כך שייעצר עליה
  spinRoulette(p, fx) {
    const idx = Math.max(0, fx.options.findIndex((o) => o.k === fx.k));
    this.roulette = { rid: Math.random().toString(36).slice(2, 10), options: fx.options, pick: idx, startedAt: Date.now(), spinMs: T.ROULETTE_SPIN, jitter: Math.random() * 0.5 - 0.25 };
    this.effect = null;
    this.phase = 'roulette';
    this.say(`${p.name} נפל/ה למלכודת! הרולטה מסתובבת…`, 'bad');
    this.alert(p.id, 'trap', 'נפלת למלכודת! הרולטה בוחרת…');
    this.changed();
    this.setTimer('roulette', T.ROULETTE, () => {
      this.roulette = null;
      if (fx.challenge) return this.trapChallenge(p, fx);
      this.runEffect('trap', fx);
    });
  }

  // מלכודת אתגר: מציגים את המלכודת, ואז שאלה נוספת – תשובה נכונה מצילה, טעות מחזירה 4 משבצות
  trapChallenge(p, fx) {
    this.effect = { type: 'trap', icon: fx.icon, text: fx.text };
    this.phase = 'effect';
    this.say(fx.text, 'bad');
    this.alert(p.id, 'trap', 'מלכודת אתגר! ענו נכון כדי להינצל');
    this.changed();
    this.setTimer('effect', T.EFFECT, () => { this.effect = null; this.askQuestion({ challenge: true }); });
  }

  // בחירת נושא (רק בלובי, רק ממסך המשחק)
  setTheme(id) {
    if (this.phase !== 'lobby' || !THEMES[id] || this.theme === id) return;
    this.theme = id;
    this.board = buildBoard(Math.max(2, this.players.filter((p) => p.connected).length), id);
    this.say(`נבחר נושא: ${THEMES[id].name}`, 'good');
    this.changed();
  }

  endTurn() {
    this.clearAll();   // השמירה למסד נעשית ב-beginTurn (שתי שמירות במקביל עלולות להגיע בסדר הפוך)
    this.beginTurn();
  }

  finish(winner) {
    this.clearAll();
    this.phase = 'finished';
    this.winnerId = winner.id;
    const mins = this.startedAt ? Math.round((Date.now() - this.startedAt) / 60000) : 0;
    this.say(`${winner.name} ניצח/ה במשחק! (${mins} דקות)`, 'good');
    this.db.saveGame(this.gameId, { finished: true, results: this.standings().map(({ id, ...r }) => r) });
    this.db.finishGame(this.gameId, winner.deviceId, this.players.map((x) => x.deviceId));
    this.changed();
  }

  // טבלת דירוג סופית: המנצח (שהגיע ראשון לסוף) במקום 1, ואחריו לפי משבצת ואז לפי תשובות נכונות
  standings() {
    const w = this.byId(this.winnerId);
    const rest = this.players.filter((p) => p !== w)
      .sort((a, b) => b.pos - a.pos || b.correct - a.correct || a.name.localeCompare(b.name, 'he'));
    const ordered = w ? [w, ...rest] : rest;
    let place = 0, prev = null;
    return ordered.map((p, i) => {
      const key = (i === 0 && w) ? 'winner' : p.pos + '|' + p.correct;
      if (key !== prev) place = i + 1;
      prev = key;
      return { place, id: p.id, name: p.name, color: p.color, pos: p.pos, correct: p.correct, wrong: p.wrong, winner: p === w };
    });
  }

  // חזרה למסך הראשי (לובי) בכל שלב במשחק: מפסיקים את המשחק, מאפסים התקדמות,
  // וכל השחקנים שהצטרפו נשארים ברשימה (גם מי שמנותק כרגע), כדי להתחיל מחדש.
  toLobby() {
    this.hold = false; this.holdAt = null;
    this.clearAll();
    if (this.gameId && this.phase !== 'finished' && this.phase !== 'lobby') this.db.abandonGame(this.gameId);
    this.players.forEach(resetPlayer);
    this.board = buildBoard(Math.max(2, this.players.filter((p) => p.connected).length), this.theme);
    this.phase = 'lobby'; this.q = null; this.dice = null; this.effect = null; this.choice = null;
    this.winnerId = null; this.gameId = null; this.turn = 0; this.extraTurn = false; this.dir = 1;
    this.say('חזרנו למסך הראשי – אפשר להתחיל משחק חדש');
    this.changed();
  }

  restart(byPlayerId) {
    // רק בסוף משחק: מסך שני/ישן שהטיימר האוטומטי שלו מתעכב לא יכול למחוק משחק חדש שכבר התחיל
    if (this.phase !== 'finished') return;
    if (byPlayerId && byPlayerId !== this.hostId) return;
    this.hold = false; this.holdAt = null;
    this.clearAll();
    this.players = this.players.filter((p) => p.connected);
    this.players.forEach(resetPlayer);
    this.board = buildBoard(Math.max(2, this.players.length), this.theme);
    this.phase = 'lobby'; this.q = null; this.dice = null; this.effect = null; this.choice = null;
    this.winnerId = null; this.gameId = null; this.turn = 0; this.extraTurn = false; this.dir = 1;
    this.say('משחק חדש! אפשר להצטרף ולסרוק את הקוד');
    this.changed();
  }

  // הסרת שחקן (רק בלובי או בסוף משחק). המכשיר לא יוכל להצטרף שוב עד שהשרת יופעל מחדש.
  kick(id) {
    if (this.phase !== 'lobby' && this.phase !== 'finished') return null;
    const p = this.byId(id);
    if (!p) return null;
    (this.banned || (this.banned = new Set())).add(p.deviceId);
    this.players = this.players.filter((x) => x !== p);
    this.say(`${p.name} הוסר/ה מהמשחק`, 'info');
    this.changed();
    return p.deviceId;
  }

  // ---------- public view ----------
  view() {
    const q = this.q;
    let question = null;
    if (q) {
      const a = q.audience;
      const voters = this.players.filter((x) => x !== this.current && x.connected);
      question = {
        id: q.id, text: q.text, category: q.meta ? q.meta.category : null, level: q.meta ? q.meta.level : null, levelName: q.meta ? q.meta.levelName : null, options: q.options, hidden: q.hidden,
        deadline: q.deadline, revealed: q.revealed, chosen: q.chosen,
        correct: q.revealed ? q.correct : null,
        used: q.used, challenge: !!q.challenge,
        audience: {
          state: a.state, endsAt: a.endsAt, counts: a.counts,
          voted: Object.keys(a.votes).length, eligible: voters.length
        }
      };
    }
    const cur = this.current;
    const b = this.board;
    return {
      v: this.version, phase: this.phase, now: Date.now(),
      board: { id: b.id, len: b.len, types: b.types.map((t) => typeChars[t]).join(''), items: b.items },
      maxLifelines: MAX_LIFELINES, elementsNeeded: ELEMENTS_FOR_REWARD,
      theme: (({ id, name, title, icon, tiles, accent, center, elements }) => ({ id, name, title, icon, tiles, accent, center, elements }))(themeOf(this.theme)),
      themes: themeList(),
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, pos: p.pos, connected: p.connected,
        skip: p.skip, freePass: !!p.freePass, slow: !!p.slow, elements: p.elements, lifelines: p.lifelines, correct: p.correct, wrong: p.wrong
      })),
      turnPlayerId: cur && this.phase !== 'lobby' ? cur.id : null,
      onHold: !!this.hold, holdAt: this.holdAt || null,
      hostId: this.hostId,
      dice: this.phase === 'lobby' ? null : this.dice, rollId: this.rollId,
      question, effect: this.effect, banner: this.banner, dir: this.dir,
      choice: this.phase === 'choose' && this.choice ? this.choice : null,
      roulette: this.phase === 'roulette' && this.roulette ? this.roulette : null,
      startedAt: this.startedAt, winnerId: this.winnerId,
      standings: this.phase === 'finished' ? this.standings() : null
    };
  }

  myVote(playerId) {
    return this.q && this.q.audience.votes[playerId] !== undefined ? this.q.audience.votes[playerId] : null;
  }
}

module.exports = { LIFELINES, Game, buildBoard, boardLength, colorFor, ELEMENTS, THEMES, MAX_PLAYERS, MAX_LIFELINES, cleanName };
