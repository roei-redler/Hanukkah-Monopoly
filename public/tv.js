if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) { this.rect(x, y, w, h); };
import * as THREE from '/vendor/three.module.min.js';

// ======================= חיבור =======================
let ws, S = null, clockOffset = 0, joinInfo = null;
const $ = (id) => document.getElementById(id);
const I = (n, c = '') => `<i class="fa-solid fa-${n} ${c}"></i>`;   // אייקון Font Awesome
const L = (x) => `<bdi dir="ltr">${x}</bdi>`;                           // מספרים בתוך טקסט RTL
// כותבים ל-DOM רק כשהתוכן באמת השתנה: פחות עבודה לטלוויזיה, ואנימציות לא מתחילות מחדש בכל עדכון
const setHtml = (el, html) => { if (el.__h !== html) { el.__h = html; el.innerHTML = html; } };
const setText = (el, text) => { if (el.__t !== text) { el.__t = text; el.textContent = text; } };
const sendWs = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));
// מפתח מסך (אם השרת דורש): נלקח פעם אחת מהכתובת ?key=... ונשמר בדפדפן, ואז מוסר מהכתובת
const TV_KEY_LOCAL = (() => {
  const u = new URL(location.href), k = u.searchParams.get('key');
  try { if (k) { localStorage.setItem('hm_tv_key', k); u.searchParams.delete('key'); history.replaceState(null, '', u.pathname + (u.search || '')); } return localStorage.getItem('hm_tv_key') || ''; } catch { return k || ''; }
})();
let canControl = true;
// החדר של הטלוויזיה הזו: הקוד מופיע ב-QR, והמפתח הסודי נשאר רק בדפדפן הזה (כך רענון או ניתוק מחזירים לאותו משחק)
let myRoom = (() => { try { const r = JSON.parse(localStorage.getItem('hm_room') || 'null'); return r && r.code && r.token ? r : null; } catch { return null; } })();

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { $('conn').classList.add('hidden'); sendWs({ t: 'hello', role: 'tv', key: TV_KEY_LOCAL || undefined, room: myRoom ? myRoom.code : undefined, token: myRoom ? myRoom.token : undefined }); };
  ws.onclose = () => { $('conn').classList.remove('hidden'); setTimeout(connect, 1500); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'init') {
      canControl = m.control !== false; document.body.classList.toggle('viewer', !canControl);
      if (m.room && m.token) { myRoom = { code: m.room, token: m.token }; try { localStorage.setItem('hm_room', JSON.stringify(myRoom)); } catch { /* מצב פרטי – נשמר עד רענון */ } }
      if (m.room) loadJoinInfo(m.room);
    }
    if (m.t === 'busy') setTimeout(() => ws.close(), 8000);   // השרת עמוס – מנסים שוב
    if (m.t === 'state') onState(m.s);
  };
}

// ======================= איכות תצוגה (התאמה אוטומטית לטלוויזיות חלשות) =======================
// רמה 0 = מלאה, 3 = הכי חסכונית. מודדים קצב פריימים בזמן אמת ויורדים רמה רק כשהמסך לא עומד בקצב.
// אפשר לכפות רמה מהכתובת: ?q=0 עד ?q=3, או ?q=auto לאיפוס הזיכרון.
const QUALITY = [
  { px: 3.7e6, ambientFps: 60 },    // px = תקציב פיקסלים לרינדור התלת-ממד (הטקסט הוא HTML ונשאר חד תמיד)
  { px: 1.5e6, ambientFps: 30 },
  { px: 0.8e6, ambientFps: 24 },
  { px: 0.42e6, ambientFps: 15 }    // ambientFps = קצב כשאין תנועה על הלוח (שאלה, לובי)
];
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* מצב פרטי */ } return null; };
const forcedQ = new URL(location.href).searchParams.get('q');
const isTvBrowser = /\bTV\b|SmartTV|SMART-TV|Web0S|WebOS|Tizen|BRAVIA|VIDAA|HbbTV|AFT[A-Z]|CrKey/i.test(navigator.userAgent);
let level = (() => {
  if (/^[0-3]$/.test(forcedQ || '')) return +forcedQ;
  const guess = isTvBrowser || (navigator.hardwareConcurrency || 4) <= 2 || (navigator.deviceMemory || 4) <= 2 ? 1 : 0;
  // רמה שנמדדה בפעם הקודמת – מתחילים מדרגה אחת מעליה, כדי שהאטה חד-פעמית לא תיתקע לתמיד
  const saved = forcedQ === 'auto' ? 0 : Math.min(3, Math.max(0, parseInt(store('hm_q') || '0', 10) || 0));
  return Math.max(guess, saved - 1);
})();

// ======================= סצנה =======================
const canvas = $('gl');
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: level === 0, powerPreference: 'high-performance' });
} catch (e) {   // דפדפן בלי WebGL2: המשחק עצמו (שאלות, תורות, מיקומים) ממשיך לעבוד גם בלי הלוח התלת-ממדי
  console.warn('[tv] אין תמיכה ב-WebGL2, ממשיכים בלי לוח תלת-ממדי', e && e.message);
  document.body.classList.add('no3d');
}
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1440);
scene.fog = new THREE.Fog(0x0a1440, 45, 90);
const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 200);
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2a66, 1.6));
const sun = new THREE.DirectionalLight(0xfff1cf, 1.9);
sun.position.set(14, 30, 10);
scene.add(sun);

// כל החומרים הם Lambert/Basic (בלי חישובי PBR לכל פיקסל) ומשותפים בין כל העצמים
// (חומרים קבועים לא משוחררים בין משחקים, אחרת הדפדפן מקמפל מחדש את תוכניות הציור והמסך נתקע לשנייה)
const boxMat = new THREE.MeshLambertMaterial(), topMat = new THREE.MeshLambertMaterial({ map: new THREE.Texture() }), pillarMat = new THREE.MeshLambertMaterial({ color: 0x1c388a });
const coinMats = new Map(), flameMat = new THREE.MeshBasicMaterial({ color: 0xffa51f }), lampMat = new THREE.MeshBasicMaterial();
const litMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// מאחד הרבה צורות קטנות לגאומטריה אחת עם צבע לכל קודקוד, כדי שכל דגם יצויר בפקודה אחת.
// part: { g: geometry, c: color, p: [x,y,z], r: [x,y,z], s: [x,y,z] | number }
function bake(parts) {
  const pos = [], nor = [], col = [], idx = []; let base = 0;
  for (const { g, c, p = [0, 0, 0], r = [0, 0, 0], s = 1 } of parts) {
    const k = g.clone();
    _m.compose(_p.set(...p), _q.setFromEuler(_e.set(...r)), Array.isArray(s) ? _s.set(...s) : _s.setScalar(s));
    k.applyMatrix4(_m); _c.set(c);
    const n = k.attributes.position.count;
    pos.push(...k.attributes.position.array); nor.push(...k.attributes.normal.array);
    for (let i = 0; i < n; i++) col.push(_c.r, _c.g, _c.b);
    for (const i of k.index.array) idx.push(i + base);
    base += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx); return out;
}
const Cyl = (a, b, h, n, open = false) => new THREE.CylinderGeometry(a, b, h, n, 1, open);
const Ball = (r, w = 10, h = 8) => new THREE.SphereGeometry(r, w, h);
const Box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const Torus = (r, t, a = 8, b = 18, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, a, b, arc);

// רצפה
const floor = new THREE.Mesh(new THREE.CircleGeometry(48, 48), new THREE.MeshLambertMaterial({ color: 0x14307f }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -0.8;
scene.add(floor);
const ring = new THREE.Mesh(new THREE.RingGeometry(17, 17.4, 72), new THREE.MeshBasicMaterial({ color: 0x6f9bff, transparent: true, opacity: .5 }));
ring.rotation.x = -Math.PI / 2; ring.position.y = -0.7; scene.add(ring);

// ניצוצות
const spark = (() => {
  const n = 220, g = new THREE.BufferGeometry(), p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, r = 6 + Math.random() * 34; p.set([Math.cos(a) * r, Math.random() * 24, Math.sin(a) * r], i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffe9a0, size: .22, transparent: true, opacity: .8 }));
  scene.add(pts); return pts;
})();

// ======================= לוח בצורת סליל (דינמי לפי אורך המשחק) =======================
let N = 0, path = [], boardId = null, geo = { R: 11.5, inner: 7.6, H: 11, revs: 2 };
const boardGroup = new THREE.Group(); scene.add(boardGroup);
const flames = [], itemSets = [];
let tiles = null, centerObj = null, centerDisc = null;
const TYPE = { s: 'start', n: 'normal', t: 'trap', u: 'surprise', f: 'finish' };

function layout(n) {
  const revs = n <= 26 ? 1 : n <= 50 ? 2 : n <= 80 ? 2.5 : 3;
  const R = Math.max(9, (n - 1) * 0.594 / revs), inner = R * 0.66, H = revs * 5.4;
  path = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), th = f * revs * Math.PI * 2, r = R + (inner - R) * f;
    path.push({ x: r * Math.cos(th), z: r * Math.sin(th), y: f * H, th });
  }
  geo = { R, inner, H, revs }; N = n;
  floor.scale.setScalar(Math.max(1, R / 11.5)); ring.scale.setScalar(Math.max(1, R / 11.5) * 0.9);
  scene.fog.near = R * 4; scene.fog.far = R * 8;
}

// התו של אייקון Font Awesome (מתוך ה-CSS), לציור על קנבס.
// בגרסה 7 הערך הוא  "X" / ""  (עם טקסט חלופי) ולכן לוקחים רק את המחרוזת הראשונה.
const faCache = new Map();
function faChar(cls) {
  if (faCache.has(cls)) return faCache.get(cls);
  const el = document.createElement('i'); el.className = 'fa-solid ' + cls; el.style.cssText = 'position:absolute;visibility:hidden';
  document.body.appendChild(el);
  const m = getComputedStyle(el, '::before').content.match(/^(["'])(.*?)\1/);
  el.remove();
  const c = m ? m[2] : ''; if (c) faCache.set(cls, c); return c;
}

function drawTile(g, x, y, size, i, type) {
  const th = (S && S.theme) || { tiles: ['#3a6fe6', '#eaf1ff'], icon: 'fa-menorah' };
  const base = { start: '#2fbf71', finish: '#f5b700', trap: '#d6333f', surprise: '#f2a900', normal: i % 2 ? th.tiles[1] : th.tiles[0] }[type];
  g.save(); g.translate(x, y); g.scale(size / 256, size / 256);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#ffffff88'; g.lineWidth = 10; g.strokeRect(10, 10, 236, 236);
  g.fillStyle = type === 'normal' && i % 2 ? '#16307a' : '#fff';
  if (type === 'normal') { g.font = '900 112px sans-serif'; g.fillText(String(i), 128, 136); }
  else {
    const icon = faChar({ start: 'fa-flag-checkered', finish: th.icon, trap: 'fa-triangle-exclamation', surprise: 'fa-gift' }[type]);
    const label = { start: 'התחלה', finish: 'סיום', trap: 'מלכודת', surprise: 'הפתעה' }[type];
    if (type === 'surprise' || type === 'finish') g.fillStyle = '#4a2c00';
    g.font = '900 96px "Font Awesome 7 Free"'; g.fillText(icon, 128, 78);
    g.font = '900 56px sans-serif'; g.fillText(label, 128, 164);
    g.font = '800 36px sans-serif'; g.fillText(String(i), 128, 216);
  }
  g.restore();
}

// כל פני המשבצות בטקסטורה אחת (אטלס) ובגאומטריה אחת, וכל הקופסאות ב-InstancedMesh אחד:
// 2 פקודות ציור ללוח שלם במקום כ-6 לכל משבצת.
function buildTiles(b) {
  const n = b.len, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const cell = Math.min(256, Math.floor((level >= 2 ? 1024 : 2048) / cols));
  const c = document.createElement('canvas'); c.width = cols * cell; c.height = rows * cell;
  const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  const pos = new Float32Array(n * 12), nor = new Float32Array(n * 12), uv = new Float32Array(n * 8), idx = [];
  const box = Box(2.7, .5, 2.9); box.setIndex([...box.index.array].filter((_, k) => k < 12 || k >= 24));   // בלי הפאה העליונה והתחתונה
  const boxes = new THREE.InstancedMesh(box, boxMat, n);
  const under = 1 / cell;   // שוליים קטנים כדי שצבע של משבצת שכנה באטלס לא יזלוג
  for (let i = 0; i < n; i++) {
    const type = TYPE[b.types[i]], p = path[i], cx = i % cols, cy = Math.floor(i / cols);
    drawTile(g, cx * cell, cy * cell, cell, i, type);
    const cs = Math.cos(p.th), sn = Math.sin(p.th);
    // סדר: שמאל-למעלה, ימין-למעלה, ימין-למטה, שמאל-למטה – כך שהטקסט ישר למי שמסתכל מבחוץ אל המרכז
    [[-1.35, 1.45, 0, 0], [-1.35, -1.45, 1, 0], [1.35, -1.45, 1, 1], [1.35, 1.45, 0, 1]].forEach(([lx, lz, u, v], k) => {
      pos.set([p.x + lx * cs - lz * sn, p.y + .25, p.z + lx * sn + lz * cs], (i * 4 + k) * 3); nor[(i * 4 + k) * 3 + 1] = 1;
      uv.set([(cx + (u ? 1 - under : under)) / cols, 1 - (cy + (v ? 1 - under : under)) / rows], (i * 4 + k) * 2);
    });
    const o = i * 4; idx.push(o, o + 3, o + 2, o, o + 2, o + 1);
    _m.makeRotationY(-p.th).setPosition(p.x, p.y, p.z); boxes.setMatrixAt(i, _m);
    boxes.setColorAt(i, _c.set(type === 'trap' ? 0x7a1d25 : 0x1d3f9c));
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); tg.setIndex(idx);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = level >= 2 ? 2 : 4;
  topMat.map.dispose(); topMat.map = map;
  const tops = new THREE.Mesh(tg, topMat);
  boxes.frustumCulled = tops.frustumCulled = false;
  boardGroup.add(boxes, tops);
  tiles = { boxes, tops, pulse: new Map() };
}
// "קפיצה" קטנה של משבצת שדורכים עליה
function pulseTiles(dt) {
  if (!tiles || !tiles.pulse.size) return;
  const pa = tiles.tops.geometry.attributes.position;
  for (const [i, v0] of tiles.pulse) {
    const v = Math.max(0, v0 - dt * 2.5), p = path[i], y = p.y + v * .45;
    if (v > 0) tiles.pulse.set(i, v); else tiles.pulse.delete(i);
    _m.makeRotationY(-p.th).setPosition(p.x, y, p.z); tiles.boxes.setMatrixAt(i, _m);
    for (let k = 0; k < 4; k++) pa.setY(i * 4 + k, y + .25);
  }
  pa.needsUpdate = true; tiles.boxes.instanceMatrix.needsUpdate = true;
}

function buildPillars(n) {
  const list = []; for (let i = 0; i < n; i += 3) list.push(path[i]);
  const im = new THREE.InstancedMesh(Cyl(.18, .18, 1, 6, true), pillarMat, list.length);
  list.forEach((p, k) => { const h = p.y + .6; im.setMatrixAt(k, _m.makeScale(1, h, 1).setPosition(p.x, h / 2 - .8, p.z)); });
  im.frustumCulled = false; boardGroup.add(im);
}

// ---------- אלמנטים לאיסוף ----------
function iconTexture(icon, fg, bg) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#ffffffcc'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.stroke();
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 64px "Font Awesome 7 Free"'; g.fillText(faChar(icon), 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// מטבע מסתובב עם אייקון (לנושאים שאין להם דגם תלת-ממדי): היקף זהב + שתי פאות עם אייקון
function coinMeshes(icon, color, size = 1) {
  const rim = bake([{ g: Cyl(.48, .48, .12, 24, true), c: 0xf6c443, p: [0, .6 * size, 0], r: [Math.PI / 2, 0, 0], s: size }]);
  const a = new THREE.CircleGeometry(.48 * size, 24).translate(0, 0, .06 * size), b = a.clone().rotateY(Math.PI);
  const face = new THREE.BufferGeometry(), na = a.attributes.position.count;
  for (const k of ['position', 'normal', 'uv']) face.setAttribute(k, new THREE.Float32BufferAttribute([...a.attributes[k].array, ...b.attributes[k].array], a.attributes[k].itemSize));
  face.setIndex([...a.index.array, ...[...b.index.array].map((i) => i + na)]); face.translate(0, .6 * size, 0);
  const k = icon + color; if (!coinMats.has(k)) coinMats.set(k, new THREE.MeshLambertMaterial({ map: iconTexture(icon, '#ffffff', color) }));
  return [[rim, litMat], [face, coinMats.get(k)]];
}
function elementMeshes(key) {
  const th = S && S.theme;
  if (th && th.id !== 'hanukkah' && th.elements && th.elements[key]) return coinMeshes(th.elements[key].icon, th.tiles[0]);
  const lit = [], glow = [], F = 0xffa51f, gold = 0xf6c443;
  if (key === 'candle') {
    lit.push({ g: Cyl(.17, .17, 1, 10), c: 0x9ec5ff, p: [0, .5, 0] });
    glow.push({ g: Ball(.13), c: F, p: [0, 1.25, 0], s: [.7, 1.5, .7] });
  } else if (key === 'menorah') {
    lit.push({ g: Cyl(.3, .42, .12, 12), c: gold, p: [0, .06, 0] }, { g: Cyl(.05, .07, .5, 6), c: gold, p: [0, .3, 0] }, { g: Box(1.5, .06, .1), c: gold, p: [0, .55, 0] });
    for (let k = 0; k < 9; k++) {
      const x = (k - 4) * .17, mid = k === 4;
      lit.push({ g: Cyl(.03, .03, mid ? .42 : .3, 5), c: 0xfff2c4, p: [x, .55 + (mid ? .26 : .18), 0] });
      glow.push({ g: Ball(.13, 6, 5), c: F, p: [x, .55 + (mid ? .56 : .42), 0], s: [.315, .675, .315] });
    }
  } else if (key === 'dreidel') {
    lit.push({ g: Box(.55, .5, .55), c: 0x2f6bff, p: [0, .75, 0] }, { g: new THREE.ConeGeometry(.39, .5, 4), c: 0x2f6bff, p: [0, .25, 0], r: [Math.PI, Math.PI / 4, 0] }, { g: Cyl(.05, .05, .35, 6), c: 0xffd23f, p: [0, 1.15, 0] });
  } else if (key === 'donut') {
    lit.push({ g: Torus(.36, .17), c: 0xd9964a, p: [0, .22, 0], r: [Math.PI / 2, 0, 0] }, { g: Torus(.36, .15), c: 0xff6fb5, p: [0, .3, 0], r: [Math.PI / 2, 0, 0], s: [1, 1, .9] });
  } else if (key === 'latke') {
    lit.push({ g: Cyl(.5, .475, .14, 16), c: 0xc98a2b, p: [0, .08, 0] }, { g: Cyl(.32, .3, .14, 16), c: 0xb87820, p: [.3, .18, .25] });
  } else { // פך שמן
    lit.push({ g: Ball(.4, 14, 10), c: 0xb5651d, p: [0, .45, 0], s: [1, 1.1, 1] }, { g: Cyl(.13, .2, .3, 10), c: 0xb5651d, p: [0, .98, 0] }, { g: Torus(.15, .04, 6, 12), c: 0xb5651d, p: [0, 1.13, 0], r: [Math.PI / 2, 0, 0] });
    glow.push({ g: Ball(.1, 8, 6), c: 0xffd23f, p: [0, 1.3, 0], s: [1, 1.4, 1] });
  }
  return glow.length ? [[bake(lit), litMat], [bake(glow), glowMat]] : [[bake(lit), litMat]];
}
function buildItems(b) {
  const byKey = new Map();
  for (const [i, key] of Object.entries(b.items)) { if (!path[i]) continue; if (!byKey.has(key)) byKey.set(key, []); byKey.get(key).push({ p: path[i], ph: Math.random() * 6.28 }); }
  for (const [key, list] of byKey) {
    const meshes = elementMeshes(key).map(([g, mat]) => { const im = new THREE.InstancedMesh(g, mat, list.length); im.frustumCulled = false; boardGroup.add(im); return im; });
    itemSets.push({ list, meshes });
  }
}
function animateItems(time) {
  for (const { list, meshes } of itemSets) {
    list.forEach(({ p, ph }, k) => {
      _m.compose(_p.set(p.x, p.y + .37 + Math.sin(time * 2 + ph) * .1, p.z), _q.setFromAxisAngle(Y_AXIS, time * 1.2 + ph), _s.setScalar(.95));
      for (const im of meshes) im.setMatrixAt(k, _m);
    });
    for (const im of meshes) im.instanceMatrix.needsUpdate = true;
  }
}

// שחרור זיכרון הכרטיס הגרפי של הלוח הקודם (בלי זה כל משחק חדש/החלפת נושא מצטברים עד קריסת הדפדפן)
function disposeBoard() {
  boardGroup.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.isInstancedMesh) o.dispose();
  });
  boardGroup.clear(); flames.length = 0; itemSets.length = 0; tiles = null; centerDisc = null; centerObj = null;
}

function buildBoard(b) {
  disposeBoard();
  layout(b.len);
  if (renderer) {
    buildTiles(b); buildPillars(b.len); buildItems(b);
    if (S && S.theme && S.theme.center !== 'menorah') buildIconCenter(S.theme); else buildMenorah();
  }
  boardId = b.id;
  if (renderer && !compiled) { compiled = true; renderer.compile(scene, camera); }   // הכנה מראש, כדי שזריקת הקוביות הראשונה לא תיתקע
}
let compiled = false;

function buildIconCenter(th) {
  const g = new THREE.Group(), gold = 0xf6c443;
  g.add(new THREE.Mesh(bake([{ g: Cyl(2.6, 3.1, .8, 28), c: gold, p: [0, -.4, 0] }, { g: Cyl(.3, .45, 2.6, 12), c: gold, p: [0, 1.1, 0] }]), litMat));
  const disc = new THREE.Group(); disc.position.y = .1; g.add(disc);
  for (const [cg, mat] of coinMeshes(th.icon, th.tiles[0], 5.2)) disc.add(new THREE.Mesh(cg, mat));
  const lampG = Ball(.26), lampM = lampMat; lampMat.color.set(th.accent || '#ffd23f');
  for (let k = 0; k < 9; k++) {   // 9 אורות סביב הבסיס – נדלקים לפי התקדמות המוביל (כמו נרות החנוכייה)
    const a = (k / 9) * Math.PI * 2, lamp = new THREE.Mesh(lampG, lampM);
    lamp.position.set(Math.cos(a) * 2.75, .15, Math.sin(a) * 2.75); lamp.visible = false; g.add(lamp); flames.push(lamp);
  }
  g.scale.setScalar(Math.max(.5, Math.min(1.5, geo.inner / 8.2)));
  centerDisc = disc; boardGroup.add(g);
}

function buildMenorah() {
  const g = new THREE.Group(), gold = 0xf6c443;
  const parts = [{ g: Cyl(2.4, 3, .8, 24), c: gold, p: [0, -.4, 0] }, { g: Cyl(.35, .5, 4, 12), c: gold, p: [0, 1.6, 0] }, { g: Box(9.4, .3, .5), c: gold, p: [0, 3.2, 0] }];
  const flG = Ball(.24), flM = flameMat;
  for (let k = 0; k < 9; k++) {
    const x = (k - 4) * 1.1, mid = k === 4, y0 = mid ? 4.5 : 3.2;
    if (mid) parts.push({ g: Cyl(.2, .2, 1.3, 8), c: gold, p: [0, 3.85, 0] });
    parts.push({ g: Cyl(.17, .17, mid ? 2.2 : 1.4, 8), c: mid ? 0xfff2c4 : 0x9ec5ff, p: [x, y0 + (mid ? 1.1 : .7), 0] });
    const fl = new THREE.Mesh(flG, flM);
    fl.scale.set(.7, 1.5, .7); fl.position.set(x, y0 + (mid ? 2.5 : 1.7), 0); fl.visible = false; g.add(fl); flames.push(fl);
  }
  g.add(new THREE.Mesh(bake(parts), litMat));
  g.scale.setScalar(Math.max(.5, Math.min(1.6, geo.inner / 8.2)));
  centerObj = g; boardGroup.add(g);
}

// ======================= דמויות =======================
// כל חלקי הדמויות מצוירים ב-InstancedMesh משותף (4 פקודות ציור לכל השחקנים יחד, גם ל-50)
const tokens = new Map();   // id -> { group, shown, target, label, ... }
const MAX_TOKENS = 64;
const tokenParts = (() => {
  const mk = (g, m) => { const im = new THREE.InstancedMesh(g, m, MAX_TOKENS); im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(im); return im; };
  const eyes = [-.16, .16].flatMap((x) => [{ g: Ball(.1, 8, 6), c: 0xffffff, p: [x, 1.1, .38] }, { g: Ball(.05, 6, 5), c: 0x111111, p: [x, 1.1, .47] }]);
  return {
    body: mk(Cyl(.42, .5, 1.35, 16).translate(0, .85, 0), new THREE.MeshLambertMaterial()),
    drip: mk(new THREE.SphereGeometry(.43, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.52, 0), new THREE.MeshLambertMaterial()),
    fixed: mk(bake([{ g: Cyl(.62, .66, .16, 18), c: 0xffffff, p: [0, .08, 0] }, ...eyes, { g: Torus(.12, .025, 5, 10, Math.PI), c: 0x331111, p: [0, .93, .46], r: [0, 0, Math.PI] }]), litMat),
    flame: mk(Ball(.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffb02e }))
  };
})();
const activeGlow = new THREE.Mesh(new THREE.RingGeometry(.9, 1.15, 28), new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide, transparent: true, opacity: .9 }));
activeGlow.rotation.x = -Math.PI / 2; activeGlow.visible = false; scene.add(activeGlow);

function nameSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.font = '900 72px "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  const w = Math.min(500, g.measureText(text).width + 50);
  g.fillStyle = '#0b1d4acc'; g.strokeStyle = color; g.lineWidth = 8;
  g.beginPath(); g.roundRect(256 - w / 2, 14, w, 100, 40); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.fillText(text, 256, 68, 460);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.position.y = 3; s.scale.set(3.4, .85, 1); s.renderOrder = 10; return s;
}
function dropLabel(t) { if (!t.label) return; t.group.remove(t.label); t.label.material.map.dispose(); t.label.material.dispose(); t.label = null; }
// תווית השם נוצרת רק כשצריך להציג אותה (עם 50 שחקנים רק המובילים והתור הנוכחי מוצגים)
function showLabel(t, on) {
  if (on && !t.label && renderer) { t.label = nameSprite(t.name, t.color); t.group.add(t.label); }
  if (t.label) t.label.visible = on;
}
function makeToken(p) {
  const group = new THREE.Group(); scene.add(group);
  const col = new THREE.Color(p.color);
  return { group, col, drip: col.clone().lerp(new THREE.Color(0xffffff), .35), label: null, name: p.name, shown: p.pos, target: p.pos, speed: 2.6, moveFrom: p.pos, color: p.color };
}

// ======================= קוביות =======================
const dice = new THREE.Group(); dice.visible = false; camera.add(dice);
dice.position.set(0, -1.6, -11); dice.scale.setScalar(.6);
const FACE_VALUES = [3, 4, 1, 6, 2, 5];                  // +x -x +y -y +z -z (הנגדיים מסתכמים ב-7)
const FACE_NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((a) => new THREE.Vector3(...a));
function pipTexture(v) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fffdf5'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#d8d2bd'; g.lineWidth = 6; g.strokeRect(3, 3, 122, 122);
  const spots = { 1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]] }[v];
  g.fillStyle = v === 1 ? '#d6333f' : '#16307a';
  spots.forEach(([x, y]) => { g.beginPath(); g.arc(30 + x * 34, 30 + y * 34, v === 1 ? 17 : 11, 0, 7); g.fill(); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const diceMats = FACE_VALUES.map((v) => new THREE.MeshLambertMaterial({ map: pipTexture(v) }));
const diceGeo = Box(2.2, 2.2, 2.2);
const diceMeshes = [0, 1].map((k) => {
  const m = new THREE.Mesh(diceGeo, diceMats); m.position.x = k ? 1.9 : -1.9; dice.add(m);
  return { mesh: m, axis: new THREE.Vector3(), final: new THREE.Quaternion(), baseX: m.position.x };
});
let rollAnim = null;
function startRoll(values) {
  diceMeshes.forEach((d, k) => {
    // הערך שיצא פונה אל הצופים (קודם הוא היה בפאה העליונה, ומול הצופים נראה מספר אחר)
    d.final.setFromUnitVectors(FACE_NORMALS[FACE_VALUES.indexOf(values[k])], FACE_NORMALS[4]);
    d.final.premultiply(_q.setFromAxisAngle(FACE_NORMALS[4], (Math.random() - .5) * .5));
    d.final.premultiply(_q.setFromEuler(_e.set(.42, k ? -.3 : .3, 0)));
    d.axis.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize();
    d.spin = 12 + Math.random() * 8;
  });
  rollAnim = { t0: performance.now(), T: 2.3 };
  dice.visible = true;
}
function updateDice(now) {
  if (!rollAnim) return;
  if (now - rollAnim.t0 > 3500) { dice.visible = false; rollAnim = null; return; }
  const t = Math.max(0, (now - rollAnim.t0) / 1000), u = Math.min(1, t / rollAnim.T);
  diceMeshes.forEach((d, k) => {
    d.mesh.quaternion.copy(d.final).premultiply(_q.setFromAxisAngle(d.axis, d.spin * (1 - u) * (1 - u)));
    d.mesh.position.y = Math.abs(Math.sin(t * 7 + k)) * 2.2 * (1 - u) * (1 - u);
    d.mesh.position.x = d.baseX + Math.sin(t * 3 + k * 2) * .5 * (1 - u);
  });
}

// ======================= מצב ולוגיקת תצוגה =======================
function onState(s) {
  const prev = S; S = s;
  clockOffset = s.now - Date.now();
  const newBoard = s.board.id !== boardId || (prev && prev.theme && s.theme && prev.theme.id !== s.theme.id);
  if (newBoard) buildBoard(s.board);
  syncPlayers(newBoard);
  renderHud(prev);
  // קוביות
  if (!prev || prev.rollId !== s.rollId) {
    if (s.phase === 'rolling' && s.dice) startRoll(s.dice);
  }
  if (s.phase === 'lobby' && rollAnim) { rollAnim = null; dice.visible = false; }
  if (prev && prev.phase !== 'finished' && s.phase === 'finished') confetti();
}

function syncPlayers(snap) {
  const ids = new Set(S.players.map((p) => p.id));
  for (const [id, t] of tokens) if (!ids.has(id)) { dropLabel(t); scene.remove(t.group); tokens.delete(id); }
  for (const p of S.players) {
    let t = tokens.get(p.id);
    if (!t) { t = makeToken(p); tokens.set(p.id, t); }
    if (t.name !== p.name) { dropLabel(t); t.name = p.name; }
    if (snap) { t.shown = t.target = t.moveFrom = p.pos; t.moving = false; }
    else if (t.target !== p.pos) {
      // מהירות לפי המרחק: גם אחרי פיגור או החלפת מקומות רחוקה הכלי מגיע תוך כ-5 שניות, כמו שהשרת מצפה
      t.target = p.pos; t.moveFrom = t.shown; t.speed = Math.max(2.6, Math.abs(p.pos - t.shown) / 4.8);
    }
  }
}

function renderHud(prev) {
  const s = S, byId = new Map(s.players.map((p) => [p.id, p]));
  const inLobby = s.phase === 'lobby';
  document.body.classList.toggle('ingame', !inLobby);
  // באנר
  const b = $('banner');
  if (s.banner && (!prev || !prev.banner || prev.banner.id !== s.banner.id)) {
    b.innerHTML = I({ good: 'circle-check', bad: 'circle-xmark', info: 'circle-info' }[s.banner.kind] || 'circle-info') + ' ' + esc(s.banner.text); b.className = s.banner.kind;
  }
  // שחקנים
  const manyPl = s.players.length > 8;
  const pl = $('players');
  pl.classList.toggle('many', manyPl); document.body.classList.toggle('manypl', manyPl);
  if (manyPl) {
    const cols = s.players.length > 30 ? 3 : 2, rows = Math.ceil(s.players.length / cols), rowH = Math.min(5.2, 74 / rows);
    pl.style.setProperty('--cols', cols); pl.style.setProperty('--colw', (cols === 3 ? 7.7 : 11.5) + 'vw'); pl.style.setProperty('--rowh', rowH + 'vh'); pl.style.setProperty('--fs', (rowH * (cols === 3 ? 0.4 : 0.5)) + 'vh');
  } else { pl.style.removeProperty('--cols'); pl.style.removeProperty('--rowh'); pl.style.removeProperty('--fs'); }
  setHtml(pl, inLobby ? '' : manyPl ? s.players.map((p) => `<div class="pl c ${p.id === s.turnPlayerId ? 'active' : ''} ${p.connected ? '' : 'off'}"><span class="dot" style="background:${p.color}"></span><span class="nm">${esc(p.name)}</span><span class="meta">${L(p.pos)}</span></div>`).join('') + (s.dir === -1 ? '<div class="dirnote" style="grid-column:1/-1">' + I('repeat') + ' סדר התורות הפוך</div>' : '') : s.players.map((p) => {
    const l = p.lifelines;
    return `<div class="pl ${p.id === s.turnPlayerId ? 'active' : ''} ${p.connected ? '' : 'off'}">
      <span class="dot" style="background:${p.color}"></span><span class="nm">${esc(p.name)}</span><span class="pos">${L(p.pos + '/' + (s.board.len - 1))}</span>
      <div class="sub2"><span class="ll"><span class="${l.audience ? '' : 'used'}">${I('users')} ${L(l.audience)}</span><span class="${l.fifty ? '' : 'used'}">${I('scissors')} ${L(l.fifty)}</span><span class="${l.swap ? '' : 'used'}">${I('shuffle')} ${L(l.swap || 0)}</span></span>
      <span class="meta">${p.skip ? I('forward-step') + ' ' : ''}${p.slow ? I('hourglass-half') + ' ' : ''}${p.freePass ? I('ticket') + ' ' : ''}${I('star')} ${L(p.elements + '/' + s.elementsNeeded)}</span></div></div>`;
  }).join('') + (s.dir === -1 && !inLobby ? '<div class="dirnote">' + I('repeat') + ' סדר התורות הפוך</div>' : ''));
  // נושא: כותרות, ובלובי – כפתורי בחירה
  if (s.theme) {
    setHtml($('logo'), `${I(s.theme.icon.replace(/^fa-/, ''))} <span id="logoTxt">${esc(s.theme.title)}</span>`);
    setHtml($('lobbyTitle'), `${I(s.theme.icon.replace(/^fa-/, ''))} ${esc(s.theme.title)}`);
    document.title = s.theme.title + ' – מסך המשחק';
    document.documentElement.style.setProperty('--accent', s.theme.accent || '#ffd23f');
  }
  if (inLobby && s.themes) {
    setHtml($('themePick'), s.themes.map((t) => `<button type="button" class="th${s.theme && t.id === s.theme.id ? ' on' : ''}" data-theme="${t.id}">${I(t.icon.replace(/^fa-/, ''))} ${esc(t.name)}</button>`).join(''));
  }
  // לובי
  $('lobby').classList.toggle('hidden', !(inLobby));
  $('lobbyPlayers').classList.toggle('small', s.players.length > 12);
  setHtml($('lobbyPlayers'), s.players.map((p) => `<span class="chip${p.connected ? '' : ' off'}${kickArm === p.id ? ' arm' : ''}" data-kick="${p.id}" title="לחיצה כפולה – הסרה מהמשחק"><span class="cd" style="background:${p.color}"></span>${esc(p.name)}${p.connected ? '' : ' ' + I('link-slash')}</span>`).join(''));
  $('menuBtn').classList.toggle('hidden', inLobby);
  const canPause = ['rolling', 'question', 'reveal', 'moving', 'effect', 'choose', 'roulette'].includes(s.phase);
  $('pauseBtn').classList.toggle('hidden', !canPause || !canControl);
  $('pauseBtn').querySelector('span').textContent = s.onHold ? 'המשך' : 'השהה';
  $('pauseBtn').querySelector('i').className = 'fa-solid ' + (s.onHold ? 'fa-play fa-flip-horizontal' : 'fa-pause');
  $('holdOverlay').classList.toggle('hidden', !s.onHold);
  if (inLobby) $('confirmLobby').classList.add('hidden');
  const nOn = s.players.filter((p) => p.connected).length;
  setHtml($('lobbyHint'), nOn ? `${nOn} שחקנים מחוברים · את המשחק מתחילים מהמסך הזה: לחצו על הכפתור או על Enter` : 'ממתינים לשחקנים…');
  $('startBtn').style.display = nOn ? '' : 'none';
  $('miniQr').classList.toggle('hidden', inLobby || !joinInfo || (s.phase === 'finished' && s.players.length > 12));   // בטבלת סיום גדולה ה-QR לא מסתיר שורות
  // קוביות
  const dc = $('diceChip');
  if (s.dice && ['question', 'reveal', 'moving', 'effect'].includes(s.phase)) { setHtml(dc, `${I('dice')} ${s.dice[0]} + ${s.dice[1]} = ${s.dice[0] + s.dice[1]}`); dc.classList.remove('hidden'); } else dc.classList.add('hidden');
  // שאלה
  renderQuestion();
  renderRoulette(s);
  // אפקט
  const ef = $('effect');
  if (s.phase === 'choose') {
    const cp = byId.get(s.turnPlayerId);
    ef.className = 'surprise'; setHtml($('effectIcon'), I('gift'));
    $('effectText').textContent = `${cp ? cp.name : ''} נחת/ה על הפתעה ובוחר/ת בטלפון…`;
    setHtml($('effectSub'), `<span>${I('road-barrier')} מכשול לשחקן אחר</span><span>${I('rocket')} קפיצה 5 קדימה</span><span>${I('ticket')} פטור משאלה בתור הבא</span><span>${I('repeat')} היפוך סדר התורות</span>`);
    ef.classList.remove('hidden'); ef.dataset.k = '';
  } else if (s.phase === 'effect' && s.effect) {
    setHtml($('effectSub'), '');
    if (ef.dataset.k !== String(s.banner && s.banner.id)) { ef.className = s.effect.type; ef.dataset.k = String(s.banner && s.banner.id); void ef.offsetWidth; }
    setHtml($('effectIcon'), I(s.effect.icon.replace(/^fa-/, ''))); $('effectText').textContent = s.effect.text; ef.classList.remove('hidden');
  } else { ef.classList.add('hidden'); ef.dataset.k = ''; }
  // ניצחון
  const w = $('winner');
  if (s.phase === 'finished') {
    const win = byId.get(s.winnerId);
    $('winName').textContent = win ? win.name : '';
    setHtml($('winBoard'), standingsTable(s.standings || [], s.board.len - 1));
    w.classList.remove('hidden'); startAutoRestart();
  } else { w.classList.add('hidden'); stopAutoRestart(); }
}

// טבלת דירוג סופית
const PLACE_ICON = { 1: 'trophy', 2: 'medal', 3: 'medal' };
function standingsTable(rows, last) {
  if (rows.length > 12) {
    const cols = Math.ceil(rows.length / 13), per = Math.ceil(rows.length / cols);
    const tbl = (chunk, first) => `<table class="stand sm"><tr><th>מקום</th><th>שחקן/ית</th><th>משבצת</th><th>נכונות</th></tr>${chunk.map((r) => `<tr class="${r.winner ? 'first' : ''}"><td class="pl-place">${PLACE_ICON[r.place] ? I(PLACE_ICON[r.place], 'm' + r.place) + ' ' : ''}${L(r.place)}</td><td class="pl-name"><span class="cd" style="background:${r.color}"></span>${esc(r.name)}</td><td>${L(r.pos + '/' + last)}</td><td>${L(r.correct)}</td></tr>`).join('')}</table>`;
    let h = '';
    for (let i = 0; i < rows.length; i += per) h += tbl(rows.slice(i, i + per));
    return `<div class="stand-cols">${h}</div>`;
  }
  const head = '<tr><th>מקום</th><th>שחקן/ית</th><th>משבצת</th><th>תשובות נכונות</th><th>שגויות</th></tr>';
  const body = rows.map((r) => `<tr class="${r.winner ? 'first' : ''}" style="animation-delay:${r.place * 0.12}s">
    <td class="pl-place">${PLACE_ICON[r.place] ? I(PLACE_ICON[r.place], 'm' + r.place) + ' ' : ''}${L(r.place)}</td>
    <td class="pl-name"><span class="cd" style="background:${r.color}"></span>${esc(r.name)}</td>
    <td>${L(r.pos + '/' + last)}</td><td>${L(r.correct)}</td><td>${L(r.wrong)}</td></tr>`).join('');
  return `<table class="stand">${head}${body}</table>`;
}

const LETTERS = ['א', 'ב', 'ג', 'ד'], LCOL = ['#3b82f6', '#ef4444', '#22a35a', '#d99a00'];
function renderQuestion() {
  const s = S, q = s.question, box = $('question');
  const show = q && ['question', 'reveal'].includes(s.phase);
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const cur = s.players.find((p) => p.id === s.turnPlayerId);
  setHtml($('qWho'), q.challenge ? `${I('skull-crossbones')} מלכודת אתגר – ${esc(cur ? cur.name : '')} חייב/ת לענות נכון כדי להינצל` : `${I('circle-question')} השאלה של ${esc(cur ? cur.name : '')}`);
  setHtml($('qMeta'), q.category ? `${esc(q.category)} · <span class="lv lv${+q.level}">${esc(q.levelName)}</span>` : '');
  box.classList.toggle('challenge', !!q.challenge);
  setText($('qText'), q.text);
  const a = q.audience, total = a.counts ? a.counts.reduce((x, y) => x + y, 0) : 0;
  setHtml($('qOptions'), q.options.map((o, i) => {
    let cls = '';
    if (q.hidden.includes(i)) cls += ' hide';
    if (q.revealed) { if (i === q.correct) cls += ' right pulse'; else if (i === q.chosen) cls += ' wrong'; }
    const pct = total ? Math.round((a.counts[i] / total) * 100) : 0;
    return `<div class="opt${cls}"><div class="bar" style="width:${a.counts ? pct : 0}%"></div>
      <span class="letter" style="background:${LCOL[i]}">${LETTERS[i]}</span><span class="txt">${esc(o)}</span>
      ${a.counts ? `<span class="cnt">${L(a.counts[i])} ${I('users')} · ${L(pct + '%')}</span>` : ''}</div>`;
  }).join(''));
  let st = '';
  if (a.state === 'open') st = `${I('users')} הקהל מצביע בטלפונים… ${L(a.voted + '/' + a.eligible)}`;
  else if (q.revealed && q.chosen === -1) st = I('clock') + ' נגמר הזמן!';
  else if (q.hidden.length) st = I('scissors') + ' 50:50 – נשארו שתי תשובות';
  setHtml($('qStatus'), st);
}

// טיימר
const nowS = () => (S && S.onHold && S.holdAt ? S.holdAt : Date.now() + clockOffset);   // בזמן השהיה השעון קפוא

// ---------- רולטת מלכודות ----------
// השרת קובע מראש איזו מלכודת יצאה; כאן רק מסובבים את הגלגל כך שייעצר עליה.
// פרופיל הסיבוב: f(t)=t^3 – מתחיל לאט, מאיץ עד מהירות גבוהה מאוד ונעצר בבת אחת בסוף.
const RL_COLORS = ['#d63c3c', '#2b2f6b', '#e67e22', '#1d5c8f', '#8e2a8f', '#2a7f62', '#b8325f', '#3d4fa3', '#9c6b14', '#5b2a86'];
let rl = null;   // { key, n, seg, total, spinMs, startedAt, lastSlice, stopped }
let audioCtx = null;
const ensureAudio = () => { try { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch {} };
addEventListener('pointerdown', ensureAudio); addEventListener('keydown', ensureAudio);
function blip(freq, dur, vol = 0.08, type = 'square') {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime;
  o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + dur);
}
function setupRoulette(r, name) {
  const n = r.options.length, seg = 360 / n;
  const wheel = $('rlWheel');
  wheel.style.background = 'conic-gradient(' + r.options.map((_, i) => RL_COLORS[i % RL_COLORS.length] + ' ' + (i * seg) + 'deg ' + ((i + 1) * seg) + 'deg').join(',') + ')';
  $('rlLabels').innerHTML = r.options.map((o, i) =>
    '<div class="rl-lab" data-i="' + i + '" style="transform: rotate(' + ((i + 0.5) * seg) + 'deg)"><div class="rl-in">' + I(o.icon.replace(/^fa-/, '')) + '<span>' + esc(o.label) + '</span></div></div>').join('');
  $('rlName').textContent = name + ' נפל/ה למלכודת!';
  $('rlResult').innerHTML = ''; $('rlResult').className = '';
  // הסיבוב הסופי: 12 סיבובים מלאים + עצירה כשמרכז הפלח הנבחר (עם סטייה קטנה) מתחת למחוג
  const land = ((-(r.pick + 0.5 + (r.jitter || 0)) * seg) % 360 + 360) % 360;
  rl = { rid: r.rid, n, seg, total: 12 * 360 + land, spinMs: r.spinMs, startedAt: r.startedAt, lastSlice: -1, stopped: false, pick: r.pick, opt: r.options[r.pick] };
  $('roulette').classList.remove('hidden', 'rl-done');
}
function frameRoulette() {
  if (!rl) return;
  const t = Math.min(1, Math.max(0, (nowS() - rl.startedAt) / rl.spinMs));
  const ang = rl.total * t * t * t;
  $('rlWheel').style.transform = 'rotate(' + ang + 'deg)';
  // תקתוק בכל מעבר פלח מתחת למחוג (רק כשאפשר להשמיע צליל בדפדפן)
  const under = Math.floor(((360 - (ang % 360)) % 360) / rl.seg);
  if (under !== rl.lastSlice && !rl.stopped) { if (rl.lastSlice !== -1 && t < 0.985) blip(900 + Math.random() * 120, 0.03, 0.05); rl.lastSlice = under; }
  if (t >= 1 && !rl.stopped) {
    rl.stopped = true;
    blip(140, 0.35, 0.18, 'sawtooth');
    $('roulette').classList.add('rl-done');
    const lab = $('rlLabels').querySelector('[data-i="' + rl.pick + '"]'); if (lab) lab.classList.add('win');
    $('rlResult').innerHTML = I(rl.opt.icon.replace(/^fa-/, '')) + ' ' + esc(rl.opt.label);
    $('rlResult').className = 'show';
  }
}
function renderRoulette(s) {
  if (s.phase === 'roulette' && s.roulette) {
    if (!rl || rl.rid !== s.roulette.rid) { const cp = s.players.find((p) => p.id === s.turnPlayerId); setupRoulette(s.roulette, cp ? cp.name : ''); }
    else rl.startedAt = s.roulette.startedAt;   // אחרי השהיה השרת מזיז את נקודת ההתחלה – הגלגל ממשיך מאותה זווית
  } else if (rl) { rl = null; $('roulette').classList.add('hidden'); }
}

function tickTimer() {
  const q = S && S.question, bar = $('qTimerBar'), num = $('qTimerNum');
  if (!q || S.phase !== 'question') { bar.style.transform = 'scaleX(1)'; setText(num, ''); return; }
  const a = q.audience;
  if (a.state === 'open') {
    const left = Math.max(0, a.endsAt - nowS()) / 1000;
    bar.style.transform = `scaleX(${left / 15})`; setText(num, `הצבעת קהל ${Math.ceil(left)}`); bar.classList.remove('low'); return;
  }
  if (!q.deadline) return;
  const left = Math.max(0, q.deadline - nowS()) / 1000;
  bar.style.transform = `scaleX(${Math.min(1, left / 30)})`; setText(num, String(Math.ceil(left)));
  bar.classList.toggle('low', left < 8);
}

// ======================= לולאת רינדור =======================
const focus = new THREE.Vector3(), tgt = new THREE.Vector3(), centerV = new THREE.Vector3();
let zoom = 0, camAng = 0.6, camTargetY = 5, camR = 33, viewY = 0, last = performance.now(), lastTick = 0, lastRaf = last;
function resize() {
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (!renderer) return;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2, Math.sqrt(QUALITY[level].px / Math.max(1, w * h))));
  renderer.setSize(w, h, false);
}
function setLevel(l) {
  level = l; document.body.dataset.q = l; document.body.classList.toggle('lite', l >= 1);
  resize();
}
const baseR = () => Math.max(geo.R * 3.2, geo.H * 3.6) * (innerWidth / innerHeight < 1.5 ? 1.2 : 1);
addEventListener('resize', resize); setLevel(level);

// מדידת קצב: רק בזמן רינדור רציף (בלי הגבלת קצב), בחלונות של כ-2 שניות
const perf = { acc: 0, n: 0, bad: 0, skipUntil: performance.now() + 2500 };
function measure(gap, now) {
  if (level >= 3 || /^[0-3]$/.test(forcedQ || '') || now < perf.skipUntil || document.hidden || gap > 1500) { perf.acc = perf.n = 0; return; }
  perf.acc += gap; perf.n++;
  if (perf.acc < 2000) return;
  const avg = perf.acc / perf.n; perf.acc = perf.n = 0;
  // עד רמה 2 שואפים ל-40 פריימים ומעלה; לרמה 3 יורדים רק מתחת ל-25 (מסך של 30Hz לא צריך לרדת עד הסוף)
  perf.bad = avg > (level < 2 ? 25 : 40) ? perf.bad + 1 : 0;
  if (perf.bad >= 2 || avg > 60) { perf.bad = 0; perf.skipUntil = now + 800; setLevel(level + 1); store('hm_q', level); }
}

const isOpen = (id) => !$(id).classList.contains('hidden');
const leadersBuf = [];
function frame(now) {
  requestAnimationFrame(frame);   // בתחילת הפונקציה: שגיאה בפריים אחד לא עוצרת את המסך
  const rafGap = now - lastRaf; lastRaf = now;
  frameRoulette();
  if (now - lastTick > 100) { lastTick = now; tickTimer(); }
  if (!renderer) return;
  // מסך מלא מכסה את הלוח (רולטה, השהיה, מדריך, אישור) – אין טעם לצייר תלת-ממד מתחתיו
  if (rl || (S && S.onHold) || guideOpen() || confirmOpen()) { last = now; perf.acc = perf.n = 0; return; }
  const phase = S ? S.phase : 'lobby', dim = phase === 'lobby' || phase === 'finished';
  let busy = !!rollAnim || zoom > .02 || phase === 'moving';
  const fps = dim ? Math.min(20, QUALITY[level].ambientFps) : busy ? 60 : QUALITY[level].ambientFps;
  if (fps < 60) { if (now - last < 1000 / fps - 4) return; perf.acc = perf.n = 0; } else measure(rafGap, now);
  // זמן אמיתי (עד רבע שנייה): גם ב-10 פריימים לשנייה הכלים זזים במהירות הנכונה ולא מפגרים אחרי השרת
  const dt = Math.min(0.25, Math.max(0, (now - last) / 1000)); last = now;
  const time = now / 1000;

  // תנועת דמויות
  let leaderPos = 0, activeT = null, n = 0;
  const groups = new Map();
  for (const t of tokens.values()) { t.key = Math.round(t.shown); const g = groups.get(t.key); if (g) g.push(t); else groups.set(t.key, [t]); }
  const many = tokens.size > 12;
  leadersBuf.length = 0;
  if (many) { for (const t of tokens.values()) leadersBuf.push(t); leadersBuf.sort((a, b) => b.shown - a.shown); leadersBuf.length = 5; }
  const scale = many ? .78 : 1;
  for (const [id, t] of tokens) {
    // הגנה: אורך הלוח משתנה בין משחקים, ולכן אף כלי לא יכול להיות מחוץ למסלול
    const target = Math.max(0, Math.min(N - 1, t.target));
    if (t.shown > N - 1) t.shown = N - 1;
    const diff = target - t.shown;
    if (Math.abs(diff) > 0.001) { t.shown += Math.sign(diff) * Math.min(Math.abs(diff), dt * t.speed); t.moving = true; } else { t.shown = target; t.moving = false; }
    const idx = Math.round(t.shown);
    if (t.moving && idx !== t.lastIdx && tiles) tiles.pulse.set(idx, 1);
    t.lastIdx = idx;
    const lo = Math.floor(t.shown), hi = Math.min(N - 1, lo + 1), f = t.shown - lo;
    const A = path[Math.max(0, lo)], B = path[hi];
    const same = groups.get(t.key), k = same.indexOf(t);
    // עד 6 כלים על משבצת: טבעת; יותר: פריסת "חמנייה" שמתפזרת על פני המשבצת ושכנותיה
    const off = same.length <= 1 ? 0 : same.length <= 6 ? 0.75 : Math.min(3.1, 0.42 * Math.sqrt(k + 1) * 1.15);
    const ang = same.length <= 6 ? (k / same.length) * 6.28 : k * 2.39996;
    const hopY = t.moving ? Math.abs(Math.sin(f * Math.PI)) * .7 : 0;
    const isActive = !!S && S.turnPlayerId === id && !dim;
    const g = t.group;
    g.position.set(A.x + (B.x - A.x) * f + Math.cos(ang) * off, A.y + (B.y - A.y) * f + .3 + hopY, A.z + (B.z - A.z) * f + Math.sin(ang) * off);
    g.rotation.y = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z);
    g.scale.setScalar(scale);
    showLabel(t, !many || isActive || leadersBuf.includes(t));
    if (isActive) {
      activeGlow.position.set(g.position.x, g.position.y + .06, g.position.z); activeGlow.scale.setScalar(scale * (1 + Math.sin(time * 5) * .1));
      g.position.y += Math.abs(Math.sin(time * 3)) * .12; activeT = t;
    }
    leaderPos = Math.max(leaderPos, t.shown);
    if (n < MAX_TOKENS) {
      g.updateMatrix();
      tokenParts.body.setMatrixAt(n, g.matrix); tokenParts.drip.setMatrixAt(n, g.matrix); tokenParts.fixed.setMatrixAt(n, g.matrix);
      _m.makeScale(.7 + Math.sin(time * 14 + id) * .08, 1.5 + Math.sin(time * 11 + id) * .2, .7).setPosition(0, 2, 0).premultiply(g.matrix);
      tokenParts.flame.setMatrixAt(n, _m);
      if (t.slot !== n) { t.slot = n; tokenParts.dirty = true; }
      if (tokenParts.dirty) { tokenParts.body.setColorAt(n, t.col); tokenParts.drip.setColorAt(n, t.drip); }
      n++;
    }
  }
  for (const k of ['body', 'drip', 'fixed', 'flame']) { tokenParts[k].count = n; tokenParts[k].instanceMatrix.needsUpdate = true; }
  if (tokenParts.dirty) { tokenParts.body.instanceColor.needsUpdate = tokenParts.drip.instanceColor.needsUpdate = true; tokenParts.dirty = false; }
  activeGlow.visible = !!activeT;
  pulseTiles(dt);
  const chip = $('stepChip');
  if (activeT && activeT.moving && phase === 'moving') {
    const total = Math.round(Math.abs(activeT.target - activeT.moveFrom)), done = Math.min(total, Math.round(Math.abs(activeT.shown - activeT.moveFrom)));
    setHtml(chip, `${I('shoe-prints')} ${L(done + ' / ' + total)} ${activeT.target >= activeT.moveFrom ? 'קדימה' : 'אחורה'}`); chip.classList.remove('hidden');
  } else chip.classList.add('hidden');
  // נרות במנורה המרכזית לפי ההתקדמות של המוביל
  const lit = phase === 'lobby' ? 9 : Math.min(9, 1 + Math.floor((leaderPos / Math.max(1, N - 1)) * 8));
  if (centerDisc) centerDisc.rotation.y = time * .6;
  if (centerObj) centerObj.rotation.y = Math.PI / 2 - camAng;   // החנוכייה תמיד עם הפנים למצלמה
  animateItems(time);
  flames.forEach((f, i) => { const order = i === 4 ? 0 : (i < 4 ? i + 1 : i); f.visible = order < lit || phase === 'finished'; f.scale.y = 1.5 + Math.sin(time * 12 + i) * .25; });

  // מצלמה: זום-אין על השחקן בזמן שהוא מתקדם, וזום-אאוט לתצוגת הלוח בין התורות
  const q = S && S.question;
  const zoomWant = activeT && (phase === 'moving' || phase === 'effect' || (phase === 'reveal' && q && q.chosen === q.correct)) ? 1 : 0;
  zoom += (zoomWant - zoom) * Math.min(1, dt * (zoomWant ? 1.8 : 1.2));
  let wantAng, wantY = geo.H * 0.47, wantR = baseR();
  if (activeT) {
    const p = activeT.group.position;
    wantAng = Math.atan2(p.z, p.x); wantY = geo.H * 0.25 + p.y * .55; wantR = baseR() * 0.91;
    focus.lerp(p, Math.min(1, dt * 7));
  } else { wantAng = camAng + dt * .12; }
  let d = wantAng - camAng; d = Math.atan2(Math.sin(d), Math.cos(d));
  camAng += activeT ? d * Math.min(1, dt * (1.1 + zoom * 3.5)) : d;
  camTargetY += (wantY - camTargetY) * Math.min(1, dt * 1.5);
  camR += (wantR - camR) * Math.min(1, dt);
  centerV.set(0, camTargetY - 0.5, 0);
  tgt.copy(centerV).lerp(focus, zoom);
  const hOff = geo.R * 1.1 + 0.5, dist = camR + (17 - camR) * zoom, hgt = hOff + (8 - hOff) * zoom;
  camera.position.set(tgt.x + Math.cos(camAng) * dist, tgt.y + hgt, tgt.z + Math.sin(camAng) * dist);
  camera.lookAt(tgt);
  const wantView = ['question', 'reveal'].includes(phase) ? innerHeight * 0.1 : 0;
  viewY += (wantView - viewY) * Math.min(1, dt * 3);
  camera.setViewOffset(innerWidth, innerHeight, 0, viewY, innerWidth, innerHeight);

  updateDice(now);
  spark.rotation.y += dt * .02;
  renderer.render(scene, camera);
}

// ======================= עזרים =======================
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function confetti() {
  const em = ['star', 'menorah', 'cookie', 'fire-flame-curved', 'trophy', 'gift'], col = ['#ffd23f', '#5dffa0', '#6f9bff', '#ff7b7b', '#ff9d00', '#d98bff'];
  for (let i = 0; i < [70, 40, 24, 14][level]; i++) {
    const e = document.createElement('div'); e.className = 'confetti'; e.innerHTML = I(em[i % em.length]); e.style.color = col[i % col.length];
    e.style.left = Math.random() * 100 + 'vw'; e.style.animationDuration = 3 + Math.random() * 4 + 's'; e.style.animationDelay = Math.random() * 2 + 's';
    e.style.fontSize = 2 + Math.random() * 4 + 'vh'; document.body.appendChild(e); setTimeout(() => e.remove(), 9500);
  }
}

let autoT = null, autoLeft = 0;
function startAutoRestart() {
  if (autoT) return; autoLeft = 40;
  autoT = setInterval(() => { autoLeft--; $('againHint').textContent = `משחק חדש יתחיל אוטומטית בעוד ${autoLeft} שניות`; if (autoLeft <= 0) { stopAutoRestart(); sendWs({ t: 'restart' }); } }, 1000);
}
function stopAutoRestart() { if (autoT) { clearInterval(autoT); autoT = null; } $('againHint').textContent = ''; }

$('startBtn').onclick = () => sendWs({ t: 'start' });
const togglePause = () => { if (S && S.phase !== 'lobby' && canControl) sendWs({ t: S.onHold ? 'resume' : 'pause' }); };
$('pauseBtn').onclick = togglePause;
$('resumeBtn').onclick = () => sendWs({ t: 'resume' });

// ======================= מדריך "איך משחקים?" =======================
// קצר ופשוט – לכל הגילאים. האלמנטים לאיסוף נלקחים מהנושא שנבחר.
function guideHtml(s) {
  const th = s && s.theme;
  const els = th && th.elements ? Object.values(th.elements) : [];
  const elIcons = els.map((e) => I(e.icon.replace(/^fa-/, ''))).join(' ');
  const elNames = els.map((e) => e.name).join(', ');
  const card = (icon, title, lines, cls = '') => `<div class="g-card ${cls}"><div class="g-ic">${I(icon)}</div><div><h2>${title}</h2>${lines.map((l) => `<p>${l}</p>`).join('')}</div></div>`;
  return [
    card('flag-checkered', 'המטרה', ['להגיע <b>ראשונים</b> למשבצת הסיום.', 'מי שמגיע ראשון – מנצח!']),
    card('qrcode', 'מצטרפים', ['סורקים את הקוד במצלמת הטלפון.', 'לחיצה על השם למעלה בטלפון – משנה אותו (לפני שהמשחק מתחיל).']),
    card('dice', 'תור', ['הקוביות נזרקות לבד.', 'עונים על שאלה בטלפון – יש <b>30 שניות</b>.', '<b>נכון</b> – מתקדמים לפי הקוביות. <b>טעות</b> – נשארים במקום.']),
    card('mobile-screen', 'מה עושים בטלפון', ['כשהתור שלכם – בוחרים תשובה.', 'כשמישהו מבקש עזרה – מצביעים.', 'מקבלים הודעה על הפתעות ומלכודות.']),
    card('life-ring', 'גלגלי הצלה', [`${I('users')} <b>שאל את הקהל</b> – כולם מצביעים, ורואים מה בחרו.`, `${I('scissors')} <b>50:50</b> – שתי תשובות לא נכונות נעלמות.`, `${I('shuffle')} <b>החלף שאלה</b> – מקבלים שאלה אחרת.`, 'בהתחלה יש אחד מכל סוג.'], 'g-good'),
    card('star', 'אלמנטים לאיסוף', [`<span class="g-els">${elIcons}</span>`, `על חלק מהמשבצות יש ${esc(elNames || 'אלמנטים')}.`, 'אוספים <b>3</b> – מקבלים גלגל הצלה נוסף (עד 4).'], 'g-good'),
    card('gift', 'משבצת הפתעה', ['בוחרים בטלפון אחת מ-4:', 'מכשול לשחקן אחר · קפיצה 5 קדימה · פטור משאלה בתור הבא · היפוך סדר התורות.'], 'g-good'),
    card('triangle-exclamation', 'משבצת מלכודת', [`${I('circle-notch')} <b>רולטה</b> מסתובבת על המסך ובוחרת מלכודת.`, 'חוזרים אחורה, מדלגים על תור, מתקדמים רק חצי, מאבדים גלגל הצלה או אלמנטים, או מתחלפים עם האחרון.', `${I('skull-crossbones')} <b>מלכודת אתגר</b> – עונים נכון וניצלים!`], 'g-bad'),
    card('trophy', 'בסוף', ['מוצגת טבלה עם כל השחקנים והמקומות.', 'בהצלחה ושיהיה כיף!'])
  ].join('');
}
const guideOpen = () => !$('guide').classList.contains('hidden');
function openGuide() { $('guideBody').innerHTML = guideHtml(S); $('guide').classList.remove('hidden'); }
function closeGuide() { $('guide').classList.add('hidden'); }
$('guideBtn').onclick = () => (guideOpen() ? closeGuide() : openGuide());
$('guideClose').onclick = closeGuide;
$('guide').addEventListener('click', (e) => { if (e.target.id === 'guide') closeGuide(); });
$('themePick').addEventListener('click', (e) => { const b = e.target.closest('[data-theme]'); if (b && canControl) sendWs({ t: 'theme', id: b.dataset.theme }); });
// הסרת שחקן מזויף/מטריד מהלובי: לחיצה ראשונה מסמנת באדום, לחיצה שנייה תוך 4 שניות מסירה
let kickArm = null, kickT = null;
$('lobbyPlayers').addEventListener('click', (e) => {
  const el = e.target.closest('[data-kick]'); if (!el || !canControl) return;
  const id = +el.dataset.kick;
  if (kickArm === id) { sendWs({ t: 'kick', id }); kickArm = null; clearTimeout(kickT); }
  else { kickArm = id; clearTimeout(kickT); kickT = setTimeout(() => { kickArm = null; if (S) renderHud(S); }, 4000); }
  if (S) renderHud(S);
});
$('againBtn').onclick = () => sendWs({ t: 'restart' });
// חזרה למסך הראשי (לובי) בכל שלב – עם אישור כדי שלא ילחצו בטעות
const confirmOpen = () => !$('confirmLobby').classList.contains('hidden');
const openConfirm = () => { if (S && S.phase !== 'lobby') $('confirmLobby').classList.remove('hidden'); };
const closeConfirm = () => $('confirmLobby').classList.add('hidden');
$('menuBtn').onclick = openConfirm;
$('lobbyNo').onclick = closeConfirm;
$('lobbyYes').onclick = () => { closeConfirm(); sendWs({ t: 'lobby' }); };
// אחרי לחיצת עכבר הכפתור לא נשאר בפוקוס, כדי ש-Enter ימשיך להפעיל את פעולת המסך
addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b && e.detail > 0) b.blur(); });
addEventListener('keydown', (e) => {
  // לפי מיקום המקש (e.code), כך שהקיצורים עובדים גם כשהמקלדת בעברית
  const isKey = (letter) => e.code === 'Key' + letter || (e.key || '').toUpperCase() === letter;
  const isHelp = isKey('H') || e.key === '?', isBack = e.key === 'Escape' || e.key === 'Backspace';
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (guideOpen()) { if (isBack || e.key === 'Enter' || isHelp) { e.preventDefault(); closeGuide(); } return; }
  // בשלט טלוויזיה עוברים בין כפתורים עם החצים: אישור על כפתור מסומן מפעיל רק אותו (ולא גם "התחלת משחק")
  if (e.key === 'Enter' && document.activeElement && document.activeElement.tagName === 'BUTTON') return;
  if (confirmOpen()) {
    if (e.key === 'Enter') { closeConfirm(); sendWs({ t: 'lobby' }); }
    else if (isBack) closeConfirm();
    return;
  }
  if (isHelp) { openGuide(); return; }
  if (isKey('P') || (e.key === 'Enter' && S && S.onHold)) { togglePause(); return; }
  if ((e.key === 'Escape' || isKey('M')) && S && S.phase !== 'lobby') { openConfirm(); return; }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && S && S.phase === 'lobby' && S.themes && canControl && !(document.activeElement && document.activeElement.tagName === 'BUTTON')) {
    const ids = S.themes.map((t) => t.id), i = ids.indexOf(S.theme.id);
    const n = (i + (e.key === 'ArrowLeft' ? 1 : -1) + ids.length) % ids.length;   // RTL: שמאלה = הבא
    sendWs({ t: 'theme', id: ids[n] }); return;
  }
  if (e.key === 'Enter' && S) { if (S.phase === 'lobby') sendWs({ t: 'start' }); else if (S.phase === 'finished') sendWs({ t: 'restart' }); }
  if (isKey('F')) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
});

// קוד ה-QR: אם השרת עוד לא מוכן (למשל בזמן פריסה) – מנסים שוב, אחרת אי אפשר להצטרף עד רענון ידני
let joinRoom = null;
function loadJoinInfo(code) {
  if (joinInfo && joinRoom === code) return;
  joinRoom = code;
  fetch('/api/join-info?room=' + encodeURIComponent(code)).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then((j) => {
    if (joinRoom !== code) return;
    joinInfo = j; $('qrBig').innerHTML = j.svg; $('miniQrImg').innerHTML = j.svg;
    $('joinUrl').textContent = j.url.replace(/^https?:\/\//, '').replace(/\?.*$/, ''); $('roomCode').textContent = code; $('miniCode').textContent = code;
    if (S) renderHud(S);
  }).catch(() => setTimeout(() => { if (joinRoom === code && !joinInfo) loadJoinInfo(code); }, 3000));
}

// הלוח מצויר עם אייקונים, לכן מחכים לגופן לפני החיבור (עד 3 שניות) – כך הלוח נבנה פעם אחת ולא פעמיים
Promise.race([document.fonts.load('900 1em "Font Awesome 7 Free"', faChar('fa-gift') || undefined).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]).then(connect);
requestAnimationFrame(frame);
window.__tv = { get S() { return S; }, get level() { return level; }, tokens, camera, scene };
