const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const QRCode = require('qrcode');
const { WebSocketServer } = require('ws');
const { createDb } = require('./db');
const { Rooms, normCode } = require('./rooms');

const PORT = Number(process.env.PORT || 3000);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;
// מפתח אופציונלי למסך המשחק: אם מוגדר, רק מסך שנפתח עם ?key=<המפתח> יכול להתחיל/לאפס משחק
const TV_KEY = String(process.env.TV_KEY || '');

// בלי זיהוי גודל מסך: מסך המשחק הוא הדף הראשי "/" (role=tv), והשחקנים נכנסים דרך "/play" (role=player).
// רק מסך המשחק יכול להתחיל משחק / משחק חדש / לחזור למסך הראשי; שחקן בטלפון לא יכול.

function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').toString().split(',')[0];
  const host = (req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).toString().split(',')[0];
  return `${proto}://${host}`;
}

async function main(dbOverride) {
  const db = dbOverride || await createDb();
  const clients = new Set();               // { ws, role, room, deviceId, playerId }

  const send = (c, obj) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(obj)); };
  const rooms = new Rooms(db);

  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  // האתר פתוח לכולם – בלי סיסמאות, ונגיש מכל רשת/דפדפן/טלוויזיה. כותרות אבטחה:
  //  CSP – רק קוד מהאתר עצמו (אין סקריפטים מוטבעים או חיצוניים), חיבור חי רק לאותו שרת, אין הטמעה במסגרת של אתר אחר.
  const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
  app.get('/healthz', (req, res) => res.json({ ok: true }));   // בלי פרטים פנימיים
  app.get('/api/join-info', async (req, res) => {
    try {
      const code = normCode(req.query.room);   // ה-QR מוביל רק לחדר של המסך הזה
      const url = `${baseUrl(req)}/play${code ? '?r=' + code : ''}`;
      if (url.length > 200) return res.status(400).json({ error: 'bad host' });
      const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#0b1d4a', light: '#ffffff' } });
      res.json({ url, svg });
    } catch (e) { res.status(500).json({ error: 'qr failed' }); }
  });
  const pub = path.join(__dirname, '..', 'public');
  // מזהה גרסה: משתנה בכל פריסה, ולכן כל קובץ JS/CSS מקבל כתובת חדשה (?v=...) והמטמון הישן לא בשימוש.
  const BUILD = (String(process.env.SOURCE_COMMIT || '').slice(0, 8) || Date.now().toString(36)) + '';
  const pageCache = {};
  function page(file) {
    return (req, res) => {
      if (!pageCache[file]) {
        pageCache[file] = fs.readFileSync(path.join(pub, file), 'utf8')
          .replace(/((?:src|href)=")(\/[^"?]+\.(?:js|css))"/g, `$1$2?v=${BUILD}"`);
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.type('html').send(pageCache[file]);
    };
  }
  app.get(['/', '/index.html'], page('index.html'));
  app.get(['/play', '/play.html'], page('play.html'));
  app.get('/check', page('check.html'));   // דף אבחון חיבור לפתיחה בטלפון/טלוויזיה
  // קוד האתר תמיד נבדק מול השרת (ETag); ספריות חיצוניות (three, אייקונים) נשמרות ליום
  app.use(express.static(pub, {
    index: false, extensions: ['html'], maxAge: 0,
    setHeaders: (res, p) => {
      res.setHeader('Cache-Control', p.replace(/\\/g, '/').includes('/vendor/') ? 'public, max-age=86400' : 'no-cache');
    }
  }));

  const server = http.createServer(app);
  // הגבלת יצירת שחקנים חדשים לכל IP (מונע מילוי 50 המקומות בשחקנים מזויפים מסקריפט). 60 בדקה – יותר מ-50 שחקנים שמצטרפים יחד מאותה רשת Wi‑Fi.
  const joinsByIp = new Map();
  function allowNewPlayer(ip) {
    const now = Date.now(), arr = (joinsByIp.get(ip) || []).filter((t) => now - t < 60000);
    if (arr.length >= 60) { joinsByIp.set(ip, arr); return false; }
    arr.push(now); joinsByIp.set(ip, arr); return true;
  }
  // הגבלות לכל IP בדקה: פתיחת חדרים חדשים, וניסיונות עם קוד חדר שגוי (מונע ניחוש קודים)
  const hits = { room: new Map(), bad: new Map() };
  function limited(kind, ip, max, count = true) {
    const now = Date.now(), arr = (hits[kind].get(ip) || []).filter((t) => now - t < 60000);
    if (count && arr.length < max) arr.push(now);
    else if (arr.length >= max) { hits[kind].set(ip, arr); return true; }
    hits[kind].set(ip, arr); return false;
  }
  async function findRoom(c, code) {
    if (limited('bad', c.ip, 30, false)) throw new Error('too many wrong room codes');
    const room = await rooms.get(code);
    if (!room) limited('bad', c.ip, 30);
    return room;
  }
  const NO_ROOM = { t: 'error', code: 'room', text: 'המשחק לא נמצא. סרקו שוב את הקוד שעל מסך הטלוויזיה.' };
  const MAX_CONN = 1000, MAX_CONN_PER_IP = 80;   // 50 שחקנים + מסכים יכולים לחלוק IP אחד (אותו Wi‑Fi)
  const perIp = new Map();
  const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const sameOrigin = (req) => {
    const origin = req.headers.origin;
    if (!origin) return true;   // לקוחות שאינם דפדפן; דפדפנים תמיד שולחים Origin
    try {
      const o = new URL(origin).host;
      const hosts = [req.headers['x-forwarded-host'], req.headers.host].filter(Boolean).map((h) => String(h).split(',')[0].trim());
      if (process.env.PUBLIC_URL) hosts.push(new URL(process.env.PUBLIC_URL).host);
      return hosts.includes(o);
    } catch { return false; }
  };
  const wss = new WebSocketServer({
    server, path: '/ws', maxPayload: 4096,
    verifyClient: ({ req }, done) => {
      if (!sameOrigin(req)) return done(false, 403, 'Forbidden origin');
      const ip = clientIp(req);
      if (clients.size >= MAX_CONN || (perIp.get(ip) || 0) >= MAX_CONN_PER_IP) return done(false, 429, 'Too many connections');
      done(true);
    }
  });

  wss.on('connection', (ws, req) => {
    const ip = clientIp(req);
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    ws.on('close', () => { const n = (perIp.get(ip) || 1) - 1; if (n <= 0) perIp.delete(ip); else perIp.set(ip, n); });
    const c = { ws, ip, room: null, role: null, deviceId: null, playerId: null, alive: true, msgs: 0, since: Date.now() };
    clients.add(c);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', async (raw) => {
      // הגבלת קצב פשוטה: עד 20 הודעות בשנייה
      if (Date.now() - c.since > 1000) { c.since = Date.now(); c.msgs = 0; }
      if (++c.msgs > 20) return;
      let m; try { m = JSON.parse(raw); } catch { return; }
      try { await handle(c, m, req); } catch (e) {
        console.error('[ws]', e.message);
        // לא הצלחנו לבדוק את החדר כרגע: המכשיר מנסה שוב, ולא מקבל בטעות "החדר לא קיים"
        if (!c.role && m && m.t === 'hello' && m.role === 'tv') send(c, { t: 'busy' });
        else if (!c.role && m && (m.t === 'hello' || m.t === 'peek')) setTimeout(() => ws.close(), 3000);
      }
    });
    ws.on('close', () => {
      clients.delete(c);
      if (!c.room) return;
      c.room.remove(c);
      if (c.role === 'player' && c.deviceId) {
        const stillThere = [...c.room.clients].some((x) => x.role === 'player' && x.deviceId === c.deviceId);
        if (!stillThere) c.room.game.setConnected(c.deviceId, false);
      }
    });
    ws.on('error', () => {});
  });

  async function helloTv(c, m) {
    // אם הוגדר TV_KEY – רק מסך עם המפתח פותח חדר ושולט בו
    const keyOk = !TV_KEY || (typeof m.key === 'string' && m.key.length === TV_KEY.length && crypto.timingSafeEqual(Buffer.from(hash(m.key)), Buffer.from(hash(TV_KEY))));
    let room = m.room ? await findRoom(c, m.room) : null, token = null, host = false;
    if (room) { host = room.isHost(m.token); if (!host && m.token) room = null; }   // מפתח לא מתאים – המסך מקבל חדר חדש משלו
    if (!room) {
      if (!keyOk) return send(c, { t: 'init', control: false });
      const made = limited('room', c.ip, 20) ? null : await rooms.create();
      if (!made) return send(c, { t: 'busy' });
      room = made.room; token = made.token; host = true;
    }
    if (c.ws.readyState !== 1) return;
    const control = host && keyOk;
    c.role = control ? 'tv' : 'viewer'; room.add(c);
    send(c, { t: 'init', control, room: room.code, token: token || undefined });   // המפתח נשלח פעם אחת בלבד, ורק למסך שפתח את החדר
    room.schedule();
  }

  async function helloPlayer(c, m, req) {
    if (typeof m.deviceId !== 'string' || !DEVICE_RE.test(m.deviceId)) return send(c, { t: 'error', text: 'מזהה מכשיר לא תקין' });
    const room = await findRoom(c, m.room);
    if (!room) return send(c, NO_ROOM);
    if (c.ws.readyState !== 1) return;            // התנתק בזמן שהחדר נטען
    const game = room.game;
    if (!game.byDevice(m.deviceId) && !allowNewPlayer(c.ip)) return send(c, { t: 'error', text: 'יותר מדי הצטרפויות מאותה רשת. נסו שוב בעוד דקה.' });
    const r = await game.join(m.deviceId, typeof m.name === 'string' ? m.name : '');
    if (r.error) return send(c, { t: 'error', text: r.error });
    c.role = 'player'; c.deviceId = m.deviceId; c.playerId = r.player.id; room.add(c);
    if (c.ws.readyState !== 1) { room.remove(c); game.setConnected(c.deviceId, false); return; }
    r.player.fingerprint = String(m.fp || '').slice(0, 80);
    r.player.ua = String(req.headers['user-agent'] || '');
    db.upsertPlayer(r.player.deviceId, r.player.fingerprint, r.player.name, r.player.ua);
    send(c, { t: 'init', you: c.playerId });
    room.schedule();
  }

  async function handle(c, m, req) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'hello': {
        if (c.role || c.joining) return;          // כל חיבור מזדהה פעם אחת בלבד (אי אפשר להחליף תפקיד/שחקן/חדר באמצע)
        c.joining = true;
        try { if (m.role === 'tv') await helloTv(c, m); else await helloPlayer(c, m, req); } finally { c.joining = false; }
        return;
      }
      case 'peek': {
        if (c.role || typeof m.deviceId !== 'string' || !DEVICE_RE.test(m.deviceId)) return;
        const room = await findRoom(c, m.room);
        if (!room) return send(c, NO_ROOM);
        const g = room.game, p = g.byDevice(m.deviceId);
        send(c, { t: 'peek', inGame: !['lobby', 'finished'].includes(g.phase), known: !!p, name: p ? p.name : null, pos: p ? p.pos : null, phase: g.phase });
        return;
      }
    }
    // מכאן והלאה: כל פעולה חלה רק על המשחק של החדר שהחיבור שייך אליו
    if (!c.room || !c.role) return;
    const game = c.room.game;
    switch (m.t) {
      case 'surprise': if (c.playerId) game.surprise(c.playerId, m.opt, m.target); return;
      case 'rename':
        if (c.role !== 'player' || typeof m.name !== 'string') return;
        if (Date.now() - (c.lastRename || 0) < 1500) return;   // הגבלת קצב לשינוי שם (כתיבה למסד)
        c.lastRename = Date.now(); game.rename(c.deviceId, m.name); return;
      // התחלת משחק ומשחק חדש – רק ממסך גדול. טלפונים (role=player) לא יכולים להתחיל.
      case 'start': if (c.role === 'tv') await game.start(null); else if (c.playerId) send(c, { t: 'toast', text: 'את המשחק מתחילים רק מהמסך הגדול' }); return;
      case 'restart': if (c.role === 'tv') game.restart(null); else if (c.playerId) send(c, { t: 'toast', text: 'משחק חדש מתחיל רק מהמסך הגדול' }); return;
      case 'lobby': if (c.role === 'tv') game.toLobby(); else if (c.playerId) send(c, { t: 'toast', text: 'חזרה למסך הראשי אפשרית רק מהמסך הגדול' }); return;
      case 'theme': if (c.role === 'tv' && typeof m.id === 'string') game.setTheme(m.id); return;   // בחירת נושא – רק ממסך המשחק
      case 'kick': {
        if (c.role !== 'tv' || !Number.isInteger(m.id)) return;
        const dev = game.kick(m.id);
        if (dev) c.room.clients.forEach((x) => { if (x.deviceId === dev) { send(x, { t: 'error', text: 'הוסרת מהמשחק על ידי המסך הראשי' }); try { x.ws.close(); } catch {} } });
        return;
      }
      case 'answer': if (c.playerId) game.answer(c.playerId, m.i); return;
      case 'lifeline': if (c.playerId && (m.type === 'audience' || m.type === 'fifty' || m.type === 'swap')) game.useLifeline(c.playerId, m.type); return;
      case 'pause': if (c.role === 'tv') game.pause(); return;      // השהיה – רק ממסך המשחק
      case 'resume': if (c.role === 'tv') game.resume(); return;
      case 'vote': if (c.playerId) game.vote(c.playerId, m.i); return;
    }
  }

  // ניקוי חיבורים שמתו
  const hb = setInterval(() => {
    for (const mp of [joinsByIp, hits.room, hits.bad]) for (const [ip, arr] of mp) if (!arr.some((t) => Date.now() - t < 60000)) mp.delete(ip);
    rooms.sweep();   // לא צוברים כתובות ישנות
    clients.forEach((c) => {
      if (!c.alive) return c.ws.terminate();
      c.alive = false; try { c.ws.ping(); } catch {}
    });
  }, 15000);

  await new Promise((r) => server.listen(PORT, r));
  console.log(`[server] מאזין על פורט ${server.address().port}`);
  const shutdown = async () => { clearInterval(hb); rooms.dispose(); server.close(); await db.close(); };
  process.on('SIGTERM', async () => { await shutdown(); process.exit(0); });
  // openRoom – לבדיקות: פותח חדר ומחזיר את המשחק שבו
  const openRoom = async () => { const { room, token } = await rooms.create(); return { code: room.code, token, game: room.game }; };
  return { server, rooms, openRoom, shutdown, port: server.address().port };
}

process.on('unhandledRejection', (e) => console.error('[server] unhandled rejection:', e && e.message ? e.message : e));
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { main };
