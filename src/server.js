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

// זיהוי מסך גדול לפי גודל החלון שהדפדפן מדווח (ולא מכשיר נייד לפי ה-User-Agent)
// הכלל: מסך גדול הוא כל מסך שאינו בגודל טלפון נייד. מודדים לפי גודל המסך הפיזי
// (ולא גודל החלון), כי חלון דפדפן בטלוויזיה/מחשב יכול להיות קטן או מדווח בפיקסלים שונים.
// טלפונים: הצלע הקצרה של המסך קטנה מ-540 פיקסלים (CSS), או User-Agent של טלפון.
const PHONE_MAX_SHORT_SIDE = 480;
function isBigScreen(m, req) {
  const ua = String((req && req.headers['user-agent']) || '');
  if (/iPhone|iPod|Android.*Mobile/i.test(ua)) return false;
  if (m.force === true) return true;   // המשתמש אישר ידנית שזה מסך גדול (?tv=1); טלפונים נחסמים לפי ה-User-Agent למעלה
  const sw = Number(m.sw) || Number(m.w), sh = Number(m.sh) || Number(m.h);
  if (!(sw > 0 && sh > 0)) return false;
  return Math.min(sw, sh) >= PHONE_MAX_SHORT_SIDE;
}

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
    onChange() { broadcast(); },
    onToast(pid, text) { clients.forEach((c) => { if (c.playerId === pid) send(c, { t: 'toast', text }); }); },
    onAlert(pid, kind, text) { clients.forEach((c) => { if (c.playerId === pid) send(c, { t: 'alert', kind, text }); }); }
  });
  await game.init();

  function broadcast() {
    const view = game.view();
    clients.forEach((c) => {
      if (!c.role) return;
      const msg = { t: 'state', s: view };
      if (c.role === 'player') { msg.you = c.playerId; msg.myVote = c.playerId ? game.myVote(c.playerId) : null; }
      send(c, msg);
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
      // בביקור הראשון אחרי כל פריסה חדשה: מנקים את מטמון הדפדפן של האתר (פעם אחת בלבד לגרסה)
      if (!String(req.headers.cookie || '').includes('hm_build=' + BUILD)) {
        res.setHeader('Clear-Site-Data', '"cache"');
        res.append('Set-Cookie', `hm_build=${BUILD}; Path=/; Max-Age=31536000; SameSite=Lax${req.secure ? '; Secure' : ''}`);
      }
      res.type('html').send(pageCache[file]);
    };
  }
  app.get(['/', '/index.html'], page('index.html'));
  app.get(['/play', '/play.html'], page('play.html'));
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
          c.big = isBigScreen(m, req);
          console.log(`[tv] מסך ${m.sw}x${m.sh}, חלון ${m.w}x${m.h}, force=${m.force === true}, big=${c.big}, ua=${String(req.headers['user-agent'] || '').slice(0, 90)}`);
          send(c, { t: 'init', big: c.big }); broadcast(); return;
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
      case 'start': if (c.role === 'tv' && c.big) await game.start(null); else if (c.playerId) send(c, { t: 'toast', text: 'את המשחק מתחילים רק מהמסך הגדול' }); return;
      case 'restart': if (c.role === 'tv' && c.big) game.restart(null); else if (c.playerId) send(c, { t: 'toast', text: 'משחק חדש מתחיל רק מהמסך הגדול' }); return;
      case 'lobby': if (c.role === 'tv' && c.big) game.toLobby(); else if (c.playerId) send(c, { t: 'toast', text: 'חזרה למסך הראשי אפשרית רק מהמסך הגדול' }); return;
      case 'screen': if (c.role === 'tv') c.big = isBigScreen(m, req); return;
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
module.exports = { main, isBigScreen };
