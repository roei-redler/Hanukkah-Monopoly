const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { WebSocketServer } = require('ws');
const { createDb } = require('./db');
const { Game } = require('./game');

const PORT = Number(process.env.PORT || 3000);
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;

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
  const clients = new Set();               // { ws, role, deviceId, playerId }

  const send = (c, obj) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(obj)); };
  const game = new Game(db, {
    onChange() { scheduleBroadcast(); },
    onToast(pid, text) { clients.forEach((c) => { if (c.playerId === pid) send(c, { t: 'toast', text }); }); },
    onAlert(pid, kind, text) { clients.forEach((c) => { if (c.playerId === pid) send(c, { t: 'alert', kind, text }); }); }
  });
  await game.init();

  // מאחדים עדכונים רצופים לשידור אחד כל ~80ms, כדי שהשרת לא יציף 50 מכשירים בעשרות הודעות בשנייה.
  let bcastTimer = null;
  function scheduleBroadcast() {
    if (bcastTimer) return;
    bcastTimer = setTimeout(() => { bcastTimer = null; broadcast(); }, 80);
  }
  function broadcast() {
    const view = game.view();
    const base = JSON.stringify(view);
    clients.forEach((c) => {
      if (!c.role || c.ws.readyState !== 1) return;
      if (c.role === 'player' && c.playerId) {
        // כל טלפון מקבל את אותו מצב ציבורי (נבנה ונסדר פעם אחת) + המידע האישי שלו
        c.ws.send(`{"t":"state","you":${c.playerId},"myVote":${JSON.stringify(game.myVote(c.playerId))},"s":${base}}`);
      } else c.ws.send(`{"t":"state","s":${base}}`);
    });
  }

  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  // האתר פתוח לכולם – בלי סיסמאות, ונגיש מכל רשת/דפדפן/טלוויזיה
  app.use((req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); next(); });
  app.get('/healthz', (req, res) => res.json({ ok: true, phase: game.phase, db: db.persistent }));
  app.get('/api/join-info', async (req, res) => {
    const url = `${baseUrl(req)}/play`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#0b1d4a', light: '#ffffff' } });
    res.json({ url, svg });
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
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  wss.on('connection', (ws, req) => {
    const c = { ws, role: null, deviceId: null, playerId: null, alive: true, msgs: 0, since: Date.now() };
    clients.add(c);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', async (raw) => {
      // הגבלת קצב פשוטה: עד 20 הודעות בשנייה
      if (Date.now() - c.since > 1000) { c.since = Date.now(); c.msgs = 0; }
      if (++c.msgs > 20) return;
      let m; try { m = JSON.parse(raw); } catch { return; }
      try { await handle(c, m, req); } catch (e) { console.error('[ws]', e); }
    });
    ws.on('close', () => {
      clients.delete(c);
      if (c.role === 'player' && c.deviceId) {
        const stillThere = [...clients].some((x) => x.role === 'player' && x.deviceId === c.deviceId);
        if (!stillThere) game.setConnected(c.deviceId, false);
      }
    });
    ws.on('error', () => {});
  });

  async function handle(c, m, req) {
    switch (m.t) {
      case 'hello': {
        if (m.role === 'tv') {
          c.role = 'tv';
          send(c, { t: 'init' }); broadcast(); return;
        }
        if (!DEVICE_RE.test(String(m.deviceId || ''))) return send(c, { t: 'error', text: 'מזהה מכשיר לא תקין' });
        c.role = 'player'; c.deviceId = m.deviceId;
        const r = await game.join(m.deviceId, m.name);
        if (r.error) { send(c, { t: 'error', text: r.error }); c.role = null; return; }
        c.playerId = r.player.id;
        r.player.fingerprint = String(m.fp || '').slice(0, 80);
        r.player.ua = String(req.headers['user-agent'] || '');
        db.upsertPlayer(r.player.deviceId, r.player.fingerprint, r.player.name, r.player.ua);
        send(c, { t: 'init', you: c.playerId });
        broadcast();
        return;
      }
      case 'peek': {
        if (!DEVICE_RE.test(String(m.deviceId || ''))) return;
        const p = game.byDevice(m.deviceId);
        send(c, { t: 'peek', inGame: !['lobby', 'finished'].includes(game.phase), known: !!p, name: p ? p.name : null, pos: p ? p.pos : null, phase: game.phase });
        return;
      }
      case 'surprise': if (c.playerId) game.surprise(c.playerId, m.opt, m.target); return;
      case 'rename': if (c.role === 'player') game.rename(c.deviceId, m.name); return;
      // התחלת משחק ומשחק חדש – רק ממסך גדול. טלפונים (role=player) לא יכולים להתחיל.
      case 'start': if (c.role === 'tv') await game.start(null); else if (c.playerId) send(c, { t: 'toast', text: 'את המשחק מתחילים רק מהמסך הגדול' }); return;
      case 'restart': if (c.role === 'tv') game.restart(null); else if (c.playerId) send(c, { t: 'toast', text: 'משחק חדש מתחיל רק מהמסך הגדול' }); return;
      case 'lobby': if (c.role === 'tv') game.toLobby(); else if (c.playerId) send(c, { t: 'toast', text: 'חזרה למסך הראשי אפשרית רק מהמסך הגדול' }); return;
      case 'answer': if (c.playerId) game.answer(c.playerId, m.i); return;
      case 'lifeline': if (c.playerId && (m.type === 'audience' || m.type === 'fifty')) game.useLifeline(c.playerId, m.type); return;
      case 'vote': if (c.playerId) game.vote(c.playerId, m.i); return;
    }
  }

  // ניקוי חיבורים שמתו
  const hb = setInterval(() => {
    clients.forEach((c) => {
      if (!c.alive) return c.ws.terminate();
      c.alive = false; try { c.ws.ping(); } catch {}
    });
  }, 15000);

  await new Promise((r) => server.listen(PORT, r));
  console.log(`[server] מאזין על פורט ${server.address().port}`);
  const shutdown = async () => { clearInterval(hb); game.clearAll(); server.close(); await db.close(); };
  process.on('SIGTERM', async () => { await shutdown(); process.exit(0); });
  return { server, game, shutdown, port: server.address().port };
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { main };
