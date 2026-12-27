// שכבת מסד הנתונים (PostgreSQL). אם DATABASE_URL לא מוגדר – המשחק עובד בזיכרון בלבד.
const crypto = require('crypto');
const SEED = require('./questions');   // { hanukkah: [...], purim: [...], ... }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS questions (
  id SERIAL PRIMARY KEY,
  hash TEXT UNIQUE NOT NULL,
  text TEXT NOT NULL,
  options JSONB NOT NULL,          -- האפשרות הראשונה היא הנכונה
  active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS players (
  device_id TEXT PRIMARY KEY,
  fingerprint TEXT,
  name TEXT NOT NULL,
  user_agent TEXT,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  games_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS games (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  winner_device_id TEXT,
  state JSONB
);
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS answer_log (
  id SERIAL PRIMARY KEY,
  game_id INTEGER,
  device_id TEXT,
  question_id INTEGER,
  chosen INTEGER,
  correct BOOLEAN,
  lifelines JSONB,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

// חנוכה נשמר עם הגיבוב המקורי (טקסט בלבד) כדי לא לשכפל שאלות קיימות במסד; נושאים חדשים – נושא+טקסט
const hashOf = (theme, text) => crypto.createHash('sha1').update(theme === 'hanukkah' ? text : theme + '|' + text).digest('hex');
const seedRows = () => Object.entries(SEED).flatMap(([theme, list]) => list.map(([text, options]) => ({ theme, text, options })));

async function createDb(poolOverride) {
  let pool = poolOverride;
  if (!pool && process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  }
  if (!pool) {
    console.warn('[db] DATABASE_URL לא מוגדר – עובד בזיכרון בלבד (ללא שמירה)');
    return memoryDb();
  }

  // המתנה קצרה למסד בעליית הקונטיינרים
  for (let i = 0; ; i++) {
    try { await pool.query('SELECT 1'); break; }
    catch (e) {
      if (i >= 30) throw e;
      console.log('[db] ממתין למסד הנתונים...', e.code || e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await pool.query(SCHEMA);
  // הרחבת הטבלה לנושאים (בטוח להריץ שוב)
  try { await pool.query("ALTER TABLE questions ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'hanukkah'"); }
  catch (e) { console.warn('[db] theme column:', e.message); }
  await pool.query('ALTER TABLE games ADD COLUMN IF NOT EXISTS room TEXT');   // לאיזה חדר שייך המשחק
  for (const { theme, text, options } of seedRows()) {
    await pool.query(
      'INSERT INTO questions(hash,text,options,theme) VALUES($1,$2,$3,$4) ON CONFLICT (hash) DO NOTHING',
      [hashOf(theme, text), text, JSON.stringify(options), theme]
    );
  }
  console.log('[db] מחובר ומוכן');

  const safe = (label, fn) => async (...a) => {
    try { return await fn(...a); } catch (e) { console.error(`[db] ${label}:`, e.message); }
  };

  return {
    persistent: true,
    loadQuestions: async () => {
      const { rows } = await pool.query('SELECT id,text,options,theme FROM questions WHERE active ORDER BY id');
      return rows.map((r) => ({ id: r.id, text: r.text, options: r.options, theme: r.theme || 'hanukkah' }));
    },
    upsertPlayer: safe('upsertPlayer', (deviceId, fp, name, ua) => pool.query(
      `INSERT INTO players(device_id,fingerprint,name,user_agent) VALUES($1,$2,$3,$4)
       ON CONFLICT (device_id) DO UPDATE SET fingerprint=$2, name=$3, user_agent=$4, last_seen=now()`,
      [deviceId, fp, name, String(ua || '').slice(0, 300)])),
    getPlayer: safe('getPlayer', async (deviceId) => {
      const { rows } = await pool.query('SELECT name FROM players WHERE device_id=$1', [deviceId]);
      return rows[0] || null;
    }),
    // מחזיר true אם החדר נוצר, false אם הקוד תפוס
    createRoom: safe('createRoom', async (code, tokenHash) => {
      const { rows } = await pool.query('INSERT INTO rooms(code,token_hash) VALUES($1,$2) ON CONFLICT (code) DO NOTHING RETURNING code', [code, tokenHash]);
      return rows.length > 0;
    }),
    // בכוונה בלי safe: תקלה במסד חייבת להיראות אחרת מ"החדר לא קיים"
    loadRoom: async (code) => {
      const { rows } = await pool.query('UPDATE rooms SET last_used=now() WHERE code=$1 RETURNING token_hash', [code]);
      return rows[0] ? { tokenHash: rows[0].token_hash } : null;
    },
    createGame: safe('createGame', async (room) => {
      const { rows } = await pool.query('INSERT INTO games(started_at,room) VALUES (now(),$1) RETURNING id', [room]);
      return rows[0].id;
    }),
    saveGame: safe('saveGame', (id, state) => pool.query('UPDATE games SET state=$2 WHERE id=$1', [id, JSON.stringify(state)])),
    abandonGame: safe('abandonGame', (id) => pool.query('UPDATE games SET finished_at=now() WHERE id=$1 AND finished_at IS NULL', [id])),
    finishGame: safe('finishGame', async (id, winnerDeviceId, deviceIds) => {
      await pool.query('UPDATE games SET finished_at=now(), winner_device_id=$2 WHERE id=$1', [id, winnerDeviceId]);
      for (const d of deviceIds) {
        await pool.query('UPDATE players SET games_played=games_played+1, wins=wins+$2 WHERE device_id=$1',
          [d, d === winnerDeviceId ? 1 : 0]);
      }
    }),
    logAnswer: safe('logAnswer', (gameId, deviceId, qid, chosen, correct, lifelines) => pool.query(
      'INSERT INTO answer_log(game_id,device_id,question_id,chosen,correct,lifelines) VALUES($1,$2,$3,$4,$5,$6)',
      [gameId, deviceId, qid, chosen, correct, JSON.stringify(lifelines)])),
    loadLastOpenGame: safe('loadLastOpenGame', async (room) => {
      const { rows } = await pool.query(
        `SELECT id,state FROM games WHERE finished_at IS NULL AND state IS NOT NULL
         AND room=$1 AND started_at > now() - interval '12 hours' ORDER BY id DESC LIMIT 1`, [room]);
      return rows[0] || null;
    }),
    close: () => pool.end()
  };
}

function memoryDb() {
  const players = new Map(), rooms = new Map();
  let gid = 0;
  return {
    persistent: false,
    loadQuestions: async () => seedRows().map((q, i) => ({ id: i + 1, ...q })),
    upsertPlayer: async (d, fp, name) => { players.set(d, { name }); },
    getPlayer: async (d) => players.get(d) || null,
    createRoom: async (code, tokenHash) => { if (rooms.has(code)) return false; rooms.set(code, { tokenHash }); return true; },
    loadRoom: async (code) => rooms.get(code) || null,
    createGame: async () => ++gid,
    saveGame: async () => {},
    abandonGame: async () => {},
    finishGame: async () => {},
    logAnswer: async () => {},
    loadLastOpenGame: async () => null,
    close: async () => {}
  };
}

module.exports = { createDb };
