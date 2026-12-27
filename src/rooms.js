// חדרים: כל טלוויזיה מקבלת חדר משלה עם משחק, שחקנים ושידורים נפרדים לגמרי.
//  code  – קוד קצר שמופיע ב-QR. מי שיש לו אותו יכול להצטרף כשחקן בלבד.
//  token – מפתח סודי שנשמר רק בדפדפן של הטלוויזיה, ורק איתו שולטים בחדר. בשרת נשמר רק הגיבוב שלו.
const crypto = require('crypto');
const { Game } = require('./game');

const ALPHABET = '23456789BCDFGHJKMNPQRSTVWXZ';   // בלי תווים שמתבלבלים (0/O, 1/I/L) ובלי תנועות, כדי שלא ייווצרו מילים
const CODE_LEN = 6;
const CODE_RE = new RegExp(`^[${ALPHABET}]{${CODE_LEN}}$`);
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 200);
const IDLE_MS = 30 * 60000;                           // חדר בלי אף מכשיר מחובר יורד מהזיכרון (המצב נשאר במסד)

const newCode = () => Array.from({ length: CODE_LEN }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const normCode = (c) => { const s = typeof c === 'string' ? c.trim().toUpperCase() : ''; return CODE_RE.test(s) ? s : null; };

class Room {
  constructor(code, tokenHash, db) {
    this.code = code; this.tokenHash = tokenHash;
    this.clients = new Set(); this.idleSince = Date.now(); this.bcastTimer = null;
    const send = (pid, obj) => { const d = JSON.stringify(obj); this.clients.forEach((c) => { if (c.playerId === pid && c.ws.readyState === 1) c.ws.send(d); }); };
    // המשחק רואה מסד נתונים שמוגבל לחדר הזה בלבד
    const roomDb = { ...db, createGame: () => db.createGame(code), loadLastOpenGame: () => db.loadLastOpenGame(code) };
    this.game = new Game(roomDb, {
      onChange: () => this.schedule(),
      onToast: (pid, text) => send(pid, { t: 'toast', text }),
      onAlert: (pid, kind, text) => send(pid, { t: 'alert', kind, text })
    });
  }
  isHost(token) {
    if (typeof token !== 'string' || !token) return false;
    return crypto.timingSafeEqual(Buffer.from(hashToken(token), 'hex'), Buffer.from(this.tokenHash, 'hex'));
  }
  add(c) { c.room = this; this.clients.add(c); this.idleSince = null; }
  remove(c) { this.clients.delete(c); if (!this.clients.size) this.idleSince = Date.now(); }
  // מאחדים עדכונים רצופים לשידור אחד כל ~80ms, כדי שהשרת לא יציף 50 מכשירים בעשרות הודעות בשנייה.
  schedule() { if (!this.bcastTimer) this.bcastTimer = setTimeout(() => { this.bcastTimer = null; this.broadcast(); }, 80); }
  broadcast() {
    if (!this.clients.size) return;
    const base = JSON.stringify(this.game.view());
    this.clients.forEach((c) => {
      if (!c.role || c.ws.readyState !== 1) return;
      // כל טלפון מקבל את המצב הציבורי של החדר שלו (נבנה ונסדר פעם אחת) + המידע האישי שלו
      if (c.role === 'player' && c.playerId) c.ws.send(`{"t":"state","you":${c.playerId},"myVote":${JSON.stringify(this.game.myVote(c.playerId))},"s":${base}}`);
      else c.ws.send(`{"t":"state","s":${base}}`);
    });
  }
  dispose() { this.game.clearAll(); clearTimeout(this.bcastTimer); this.bcastTimer = null; }
}

class Rooms {
  constructor(db) {
    let questions = null;
    this.db = { ...db, loadQuestions: () => (questions || (questions = db.loadQuestions())) };   // מאגר השאלות נטען פעם אחת לכל החדרים
    this.map = new Map(); this.loading = new Map();
  }
  sweep(now = Date.now(), idle = IDLE_MS) {
    for (const [code, r] of this.map) if (!r.clients.size && r.idleSince !== null && now - r.idleSince >= idle) { r.dispose(); this.map.delete(code); }
  }
  hasSpace() {
    if (this.map.size + this.loading.size < MAX_ROOMS) return true;
    this.sweep(Date.now(), 60000);   // עומס: מפנים קודם חדרים שריקים יותר מדקה
    return this.map.size + this.loading.size < MAX_ROOMS;
  }
  async create() {
    if (!this.hasSpace()) return null;
    for (let i = 0; i < 5; i++) {
      const code = newCode(), token = crypto.randomBytes(24).toString('base64url');
      if (this.map.has(code) || !(await this.db.createRoom(code, hashToken(token)))) continue;   // הקוד תפוס – מגרילים אחר
      const room = new Room(code, hashToken(token), this.db);
      this.map.set(code, room);
      await room.game.init();
      return { room, token };
    }
    return null;
  }
  // חדר קיים: מהזיכרון, או מהמסד (אחרי הפעלה מחדש של השרת) – כולל המשחק שהיה פתוח בו
  async get(raw) {
    const code = normCode(raw); if (!code) return null;
    if (this.map.has(code)) return this.map.get(code);
    if (this.loading.has(code)) return this.loading.get(code);
    if (!this.hasSpace()) throw new Error('too many active rooms');
    const p = (async () => {
      const row = await this.db.loadRoom(code); if (!row) return null;
      const room = new Room(code, row.tokenHash, this.db);
      await room.game.init();
      this.map.set(code, room); return room;
    })();
    this.loading.set(code, p);
    try { return await p; } finally { this.loading.delete(code); }
  }
  dispose() { this.map.forEach((r) => r.dispose()); }
}

module.exports = { Rooms, normCode };
