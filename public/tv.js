if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) { this.rect(x, y, w, h); };
import * as THREE from '/vendor/three.module.min.js';

// ======================= חיבור =======================
let ws, S = null, clockOffset = 0, joinInfo = null, firstState = true;
const $ = (id) => document.getElementById(id);
const I = (n, c = '') => `<i class="fa-solid fa-${n} ${c}"></i>`;   // אייקון Font Awesome
const L = (x) => `<bdi dir="ltr">${x}</bdi>`;                           // מספרים בתוך טקסט RTL
let fontsOk = false;
const sendWs = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));
// מפתח מסך (אם השרת דורש): נלקח פעם אחת מהכתובת ?key=... ונשמר בדפדפן, ואז מוסר מהכתובת
const TV_KEY_LOCAL = (() => {
  const u = new URL(location.href), k = u.searchParams.get('key');
  try { if (k) { localStorage.setItem('hm_tv_key', k); u.searchParams.delete('key'); history.replaceState(null, '', u.pathname + (u.search || '')); } return localStorage.getItem('hm_tv_key') || ''; } catch { return k || ''; }
})();
let canControl = true;

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { $('conn').classList.add('hidden'); sendWs({ t: 'hello', role: 'tv', key: TV_KEY_LOCAL || undefined }); };
  ws.onclose = () => { $('conn').classList.remove('hidden'); setTimeout(connect, 1500); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'init') { canControl = m.control !== false; document.body.classList.toggle('viewer', !canControl); }
    if (m.t === 'state') onState(m.s);
  };
}

// ======================= סצנה =======================
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1440);
scene.fog = new THREE.Fog(0x0a1440, 45, 90);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2a66, 1.25));
const sun = new THREE.DirectionalLight(0xfff1cf, 1.6);
sun.position.set(14, 30, 10);
scene.add(sun);

// רצפה
const floor = new THREE.Mesh(new THREE.CircleGeometry(48, 64), new THREE.MeshStandardMaterial({ color: 0x14307f, roughness: .9 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -0.8;
scene.add(floor);
const ring = new THREE.Mesh(new THREE.RingGeometry(17, 17.4, 96), new THREE.MeshBasicMaterial({ color: 0x6f9bff, side: THREE.DoubleSide, transparent: true, opacity: .5 }));
ring.rotation.x = -Math.PI / 2; ring.position.y = -0.75; scene.add(ring);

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
const flames = [], itemMeshes = [], tileMeshes = [];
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

// התו של אייקון Font Awesome (מתוך ה-CSS), לציור על קנבס
function faChar(cls) {
  const el = document.createElement('i'); el.className = 'fa-solid ' + cls; el.style.cssText = 'position:absolute;visibility:hidden';
  document.body.appendChild(el);
  const c = getComputedStyle(el, '::before').content.replace(/^"|"$/g, '');
  el.remove(); return c;
}

function tileTexture(i, type) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const th = (S && S.theme) || { tiles: ['#3a6fe6', '#eaf1ff'], icon: 'fa-menorah' };
  const base = { start: '#2fbf71', finish: '#f5b700', trap: '#d6333f', surprise: '#f2a900', normal: i % 2 ? th.tiles[1] : th.tiles[0] }[type];
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#ffffff88'; g.lineWidth = 10; g.strokeRect(8, 8, 240, 240);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  const dark = type === 'normal' && i % 2;
  g.fillStyle = dark ? '#16307a' : '#fff';
  if (type === 'normal') { g.font = '900 100px sans-serif'; g.fillText(String(i), 128, 150); }
  else {
    const icon = faChar({ start: 'fa-flag-checkered', finish: th.icon, trap: 'fa-triangle-exclamation', surprise: 'fa-gift' }[type]);
    const label = { start: 'התחלה', finish: 'סיום', trap: 'מלכודת', surprise: 'הפתעה' }[type];
    g.font = '900 100px "Font Awesome 7 Free"'; g.fillText(icon, 128, 100);
    g.font = '900 54px sans-serif'; g.fillStyle = type === 'surprise' ? '#4a2c00' : '#fff'; g.fillText(label, 128, 190);
    g.font = '800 34px sans-serif'; g.fillText(String(i), 128, 232);
  }
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace; return t;
}

// דגמי אלמנטי חנוכה קטנים שמוצבים על המשבצות
// מטבע מסתובב עם אייקון (לאלמנטים של נושאים שאין להם דגם תלת-ממדי)
function iconTexture(icon, fg, bg) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 62, 0, 7); g.fill();
  g.strokeStyle = '#ffffffcc'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.stroke();
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 64px "Font Awesome 7 Free"'; g.fillText(faChar(icon), 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function makeIconCoin(icon, color, size = 1) {
  const g = new THREE.Group();
  const face = new THREE.MeshStandardMaterial({ map: iconTexture(icon, '#ffffff', color), roughness: .4, metalness: .2 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xf6c443, metalness: .7, roughness: .3 });
  const coin = new THREE.Mesh(new THREE.CylinderGeometry(.48 * size, .48 * size, .12 * size, 28), [rim, face, face]);
  coin.rotation.x = Math.PI / 2; coin.position.y = .6 * size; g.add(coin);
  return g;
}
function makeElement(key) {
  const th = S && S.theme;
  if (th && th.id !== 'hanukkah' && th.elements && th.elements[key]) return makeIconCoin(th.elements[key].icon, th.tiles[0]);
  const g = new THREE.Group();
  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .45, ...o });
  const flame = () => { const f = new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffa51f })); f.scale.set(.7, 1.5, .7); return f; };
  if (key === 'candle') {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, 1, 12), M(0x9ec5ff)); c.position.y = .5; g.add(c);
    const f = flame(); f.position.y = 1.25; g.add(f);
  } else if (key === 'menorah') {
    const gold = M(0xf6c443, { metalness: .8, roughness: .25 });
    const b = new THREE.Mesh(new THREE.CylinderGeometry(.3, .42, .12, 14), gold); b.position.y = .06; g.add(b);
    const s = new THREE.Mesh(new THREE.CylinderGeometry(.05, .07, .5, 8), gold); s.position.y = .3; g.add(s);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.5, .06, .1), gold); bar.position.y = .55; g.add(bar);
    for (let k = 0; k < 9; k++) {
      const x = (k - 4) * .17, mid = k === 4;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, mid ? .42 : .3, 6), M(0xfff2c4)); c.position.set(x, .55 + (mid ? .26 : .18), 0); g.add(c);
      const f = flame(); f.scale.multiplyScalar(.45); f.position.set(x, .55 + (mid ? .56 : .42), 0); g.add(f);
    }
  } else if (key === 'dreidel') {
    const blue = M(0x2f6bff);
    const body = new THREE.Mesh(new THREE.BoxGeometry(.55, .5, .55), blue); body.position.y = .75; g.add(body);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(.39, .5, 4), blue); tip.rotation.x = Math.PI; tip.rotation.y = Math.PI / 4; tip.position.y = .25; g.add(tip);
    const h = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .35, 8), M(0xffd23f)); h.position.y = 1.15; g.add(h);
  } else if (key === 'donut') {
    const d = new THREE.Mesh(new THREE.TorusGeometry(.36, .17, 12, 24), M(0xd9964a)); d.rotation.x = Math.PI / 2; d.position.y = .22; g.add(d);
    const gl = new THREE.Mesh(new THREE.TorusGeometry(.36, .15, 12, 24, Math.PI * 2), M(0xff6fb5)); gl.rotation.x = Math.PI / 2; gl.scale.set(1, 1, .6); gl.position.y = .3; g.add(gl);
  } else if (key === 'latke') {
    [[0, 0, .5, 0xc98a2b], [.3, .25, .32, 0xb87820]].forEach(([x, z, r, col], i) => {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(r, r * .95, .14, 18), M(col)); l.position.set(x, .08 + i * .1, z); g.add(l);
    });
  } else { // oil jug
    const clay = M(0xb5651d);
    const b = new THREE.Mesh(new THREE.SphereGeometry(.4, 16, 12), clay); b.scale.y = 1.1; b.position.y = .45; g.add(b);
    const n = new THREE.Mesh(new THREE.CylinderGeometry(.13, .2, .3, 12), clay); n.position.y = .98; g.add(n);
    const r = new THREE.Mesh(new THREE.TorusGeometry(.15, .04, 8, 14), clay); r.rotation.x = Math.PI / 2; r.position.y = 1.13; g.add(r);
    const gold = new THREE.Mesh(new THREE.SphereGeometry(.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffd23f })); gold.position.set(0, 1.3, 0); gold.scale.y = 1.4; g.add(gold);
  }
  g.scale.setScalar(.95);
  return g;
}

function buildBoard(b) {
  while (boardGroup.children.length) boardGroup.remove(boardGroup.children[0]);
  flames.length = 0; itemMeshes.length = 0; tileMeshes.length = 0;
  layout(b.len);
  const geo3 = new THREE.BoxGeometry(2.7, 0.5, 2.9);
  for (let i = 0; i < b.len; i++) {
    const type = TYPE[b.types[i]], p = path[i];
    const side = new THREE.MeshStandardMaterial({ color: type === 'trap' ? 0x7a1d25 : 0x1d3f9c, roughness: .6 });
    const top = new THREE.MeshStandardMaterial({ map: tileTexture(i, type), roughness: .45 });
    const m = new THREE.Mesh(geo3, [side, side, top, side, side, side]);
    m.position.set(p.x, p.y, p.z); m.rotation.y = -p.th;
    boardGroup.add(m); m.userData = { baseY: p.y, pulse: 0 }; tileMeshes[i] = m;
    if (i % 3 === 0) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, p.y + .8, 8), new THREE.MeshStandardMaterial({ color: 0x2a4fb5, transparent: true, opacity: .55 }));
      col.position.set(p.x, (p.y - .8) / 2 - .05, p.z); boardGroup.add(col);
    }
    if (b.items[i]) {
      const el = makeElement(b.items[i]);
      // בצד המשבצת כדי שלא יסתיר את המספר ואת הדמות
      el.userData = { baseY: p.y + .25, ph: Math.random() * 6.28 };
      el.position.set(p.x, p.y + .25, p.z);
      boardGroup.add(el); itemMeshes.push(el);
    }
  }
  if (S && S.theme && S.theme.center !== 'menorah') buildIconCenter(S.theme); else buildMenorah();
  boardId = b.id;
}

function buildIconCenter(th) {
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xf6c443, metalness: .8, roughness: .25, emissive: 0x3a2800 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.1, .8, 32), gold); base.position.y = -.4; g.add(base);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(.3, .45, 2.6, 16), gold); stem.position.y = 1.1; g.add(stem);
  const disc = makeIconCoin(th.icon, th.tiles[0], 5.2); disc.position.y = .1; disc.userData.spin = true; g.add(disc);
  g.userData.disc = disc;
  for (let k = 0; k < 9; k++) {   // 9 אורות סביב הבסיס – נדלקים לפי התקדמות המוביל (כמו נרות החנוכייה)
    const a = (k / 9) * Math.PI * 2;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(.26, 12, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(th.accent || '#ffd23f') }));
    lamp.position.set(Math.cos(a) * 2.75, .15, Math.sin(a) * 2.75); lamp.visible = false; g.add(lamp); flames.push(lamp);
  }
  g.scale.setScalar(Math.max(.5, Math.min(1.5, geo.inner / 8.2)));
  centerDisc = disc;
  boardGroup.add(g);
}
let centerDisc = null;

function buildMenorah() {
  centerDisc = null;
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xf6c443, metalness: .8, roughness: .25, emissive: 0x4a3200 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3, .8, 24), gold); base.position.y = -.4; g.add(base);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(.35, .5, 4, 16), gold); stem.position.y = 1.6; g.add(stem);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(9.4, .3, .5), gold); bar.position.y = 3.2; g.add(bar);
  for (let k = 0; k < 9; k++) {
    const x = (k - 4) * 1.1, mid = k === 4;
    const y0 = mid ? 4.5 : 3.2;
    const candle = new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, mid ? 2.2 : 1.4, 10), new THREE.MeshStandardMaterial({ color: mid ? 0xfff2c4 : 0x9ec5ff, emissive: 0x111111 }));
    candle.position.set(x, y0 + (mid ? 1.1 : .7), 0); g.add(candle);
    const fl = new THREE.Mesh(new THREE.SphereGeometry(.24, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffa51f }));
    fl.scale.set(.7, 1.5, .7); fl.position.set(x, y0 + (mid ? 2.5 : 1.7), 0); fl.visible = false; g.add(fl);
    flames.push(fl);
  }
  g.scale.setScalar(Math.max(.5, Math.min(1.6, geo.inner / 8.2)));
  boardGroup.add(g);
}

// ======================= דמויות =======================
const tokens = new Map();   // id -> { group, shown, hop, label, ... }
function nameSprite(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.font = '900 72px "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
  const w = Math.min(500, g.measureText(text).width + 50);
  g.fillStyle = '#0b1d4acc'; g.strokeStyle = color; g.lineWidth = 8;
  g.beginPath(); g.roundRect(256 - w / 2, 14, w, 100, 40); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.fillText(text, 256, 68, 480);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(3.4, .85, 1); s.renderOrder = 10; return s;
}

function makeToken(p) {
  const group = new THREE.Group();
  const col = new THREE.Color(p.color);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.42, .5, 1.35, 20), new THREE.MeshStandardMaterial({ color: col, roughness: .35 }));
  body.position.y = .85; group.add(body);
  const drip = new THREE.Mesh(new THREE.SphereGeometry(.43, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: col.clone().lerp(new THREE.Color(0xffffff), .35) }));
  drip.position.y = 1.52; group.add(drip);
  const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(.62, .66, .16, 24), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .3 }));
  baseRing.position.y = .08; group.add(baseRing);
  const face = new THREE.Group(); // פנים שמסתכלות על המצלמה
  [-.16, .16].forEach((x) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(.1, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); e.position.set(x, 1.1, .38);
    const pu = new THREE.Mesh(new THREE.SphereGeometry(.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0x111111 })); pu.position.set(x, 1.1, .47);
    face.add(e, pu);
  });
  const smile = new THREE.Mesh(new THREE.TorusGeometry(.12, .025, 6, 14, Math.PI), new THREE.MeshBasicMaterial({ color: 0x331111 }));
  smile.position.set(0, .93, .4); smile.rotation.z = Math.PI; face.add(smile);
  group.add(face);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(.2, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffb02e }));
  flame.scale.set(.7, 1.5, .7); flame.position.y = 2.0; group.add(flame);
  const glow = new THREE.Mesh(new THREE.RingGeometry(.9, 1.15, 32), new THREE.MeshBasicMaterial({ color: 0xffd23f, side: THREE.DoubleSide, transparent: true, opacity: .9 }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = .06; glow.visible = false; group.add(glow);
  const label = nameSprite(p.name, p.color); label.position.y = 3.0; group.add(label);
  scene.add(group);
  return { group, face, flame, glow, label, name: p.name, shown: p.pos, hop: 0, color: p.color };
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
const diceMats = FACE_VALUES.map((v) => new THREE.MeshStandardMaterial({ map: pipTexture(v), roughness: .35 }));
const diceMeshes = [0, 1].map((k) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), diceMats); m.position.x = k ? 1.9 : -1.9; dice.add(m);
  return { mesh: m, axis: new THREE.Vector3(), final: new THREE.Quaternion(), baseX: m.position.x };
});
let rollAnim = null;
function startRoll(values) {
  const T = 2.5;
  diceMeshes.forEach((d, k) => {
    const v = values[k], idx = FACE_VALUES.indexOf(v);
    d.final.setFromUnitVectors(FACE_NORMALS[idx], new THREE.Vector3(0, 1, 0));
    d.final.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * 6.28));
    d.axis.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize();
    d.spin = 12 + Math.random() * 8;
  });
  rollAnim = { t0: performance.now(), T };
  dice.visible = true;
}
function updateDice(now) {
  if (!rollAnim) return;
  const t = (now - rollAnim.t0) / 1000, u = Math.min(1, t / rollAnim.T);
  diceMeshes.forEach((d, k) => {
    const ang = d.spin * (1 - u) * (1 - u);
    const q = new THREE.Quaternion().setFromAxisAngle(d.axis, ang);
    d.mesh.quaternion.copy(d.final).premultiply(q);
    d.mesh.position.y = Math.abs(Math.sin(t * 7 + k)) * 2.2 * (1 - u) * (1 - u) + 0;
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
  if (prev && prev.phase !== 'finished' && s.phase === 'finished') confetti();
  firstState = false;
}

function syncPlayers(snap) {
  const ids = new Set(S.players.map((p) => p.id));
  for (const [id, t] of tokens) if (!ids.has(id)) { scene.remove(t.group); tokens.delete(id); }
  for (const p of S.players) {
    let t = tokens.get(p.id);
    if (!t) { t = makeToken(p); tokens.set(p.id, t); }
    if (t.name !== p.name) { t.group.remove(t.label); t.label = nameSprite(p.name, p.color); t.label.position.y = 3.0; t.group.add(t.label); t.name = p.name; }
    t.target = p.pos; t.connected = p.connected; if (snap) t.shown = p.pos;
  }
}

function renderHud(prev) {
  const s = S, byId = new Map(s.players.map((p) => [p.id, p]));
  const inLobby = s.phase === 'lobby';
  // באנר
  const b = $('banner');
  if (s.banner && (!prev || !prev.banner || prev.banner.id !== s.banner.id)) {
    b.innerHTML = I({ good: 'circle-check', bad: 'circle-xmark', info: 'circle-info' }[s.banner.kind] || 'circle-info') + ' ' + esc(s.banner.text); b.className = s.banner.kind;
  }
  // שחקנים
  const manyPl = s.players.length > 8;
  const pl = $('players');
  pl.classList.toggle('many', manyPl);
  if (manyPl) {
    const cols = s.players.length > 30 ? 3 : 2, rows = Math.ceil(s.players.length / cols), rowH = Math.min(5.2, 74 / rows);
    pl.style.setProperty('--cols', cols); pl.style.setProperty('--rowh', rowH + 'vh'); pl.style.setProperty('--fs', (rowH * 0.5) + 'vh');
  } else { pl.style.removeProperty('--cols'); pl.style.removeProperty('--rowh'); pl.style.removeProperty('--fs'); }
  $('players').innerHTML = inLobby ? '' : manyPl ? s.players.map((p) => `<div class="pl c ${p.id === s.turnPlayerId ? 'active' : ''} ${p.connected ? '' : 'off'}"><span class="dot" style="background:${p.color}"></span><span class="nm">${esc(p.name)}</span><span class="meta">${L(p.pos)}</span></div>`).join('') + (s.dir === -1 ? '<div class="dirnote" style="grid-column:1/-1">' + I('repeat') + ' סדר התורות הפוך</div>' : '') : s.players.map((p) => {
    const l = p.lifelines;
    return `<div class="pl ${p.id === s.turnPlayerId ? 'active' : ''} ${p.connected ? '' : 'off'}">
      <span class="dot" style="background:${p.color}"></span><span class="nm">${esc(p.name)}</span>
      <span class="ll"><span class="${l.audience ? '' : 'used'}">${I('users')} ${L(l.audience)}</span> <span class="${l.fifty ? '' : 'used'}">${I('scissors')} ${L(l.fifty)}</span> <span class="${l.swap ? '' : 'used'}">${I('shuffle')} ${L(l.swap || 0)}</span></span>
      <span class="meta">${I('fire-flame-curved')} ${L(p.elements + '/' + s.elementsNeeded)} · ${L(p.pos + '/' + (s.board.len - 1))}${p.skip ? ' ' + I('forward-step') : ''}${p.slow ? ' ' + I('hourglass-half') : ''}${p.freePass ? ' ' + I('ticket') : ''}</span></div>`;
  }).join('') + (s.dir === -1 && !inLobby ? '<div class="dirnote">' + I('repeat') + ' סדר התורות הפוך</div>' : '');
  // נושא: כותרות, ובלובי – כפתורי בחירה
  if (s.theme) {
    $('logo').innerHTML = `${I(s.theme.icon.replace(/^fa-/, ''))} <span id="logoTxt">${esc(s.theme.title)}</span>`;
    $('lobbyTitle').innerHTML = `${I(s.theme.icon.replace(/^fa-/, ''))} ${esc(s.theme.title)}`;
    document.title = s.theme.title + ' – מסך המשחק';
    document.documentElement.style.setProperty('--accent', s.theme.accent || '#ffd23f');
  }
  if (inLobby && s.themes) {
    $('themePick').innerHTML = s.themes.map((t) => `<button type="button" class="th${s.theme && t.id === s.theme.id ? ' on' : ''}" data-theme="${t.id}">${I(t.icon.replace(/^fa-/, ''))} ${esc(t.name)}</button>`).join('');
  }
  // לובי
  $('lobby').classList.toggle('hidden', !(inLobby));
  $('lobbyPlayers').classList.toggle('small', s.players.length > 12);
  $('lobbyPlayers').innerHTML = s.players.map((p) => `<span class="chip${p.connected ? '' : ' off'}${kickArm === p.id ? ' arm' : ''}" data-kick="${p.id}" title="לחיצה כפולה – הסרה מהמשחק"><span class="cd" style="background:${p.color}"></span>${esc(p.name)}${p.connected ? '' : ' ' + I('link-slash')}</span>`).join('');
  $('menuBtn').classList.toggle('hidden', inLobby);
  const canPause = ['rolling', 'question', 'reveal', 'moving', 'effect', 'choose', 'roulette'].includes(s.phase);
  $('pauseBtn').classList.toggle('hidden', !canPause || !canControl);
  $('pauseBtn').querySelector('span').textContent = s.onHold ? 'המשך' : 'השהה';
  $('pauseBtn').querySelector('i').className = 'fa-solid ' + (s.onHold ? 'fa-play fa-flip-horizontal' : 'fa-pause');
  $('holdOverlay').classList.toggle('hidden', !s.onHold);
  if (inLobby) $('confirmLobby').classList.add('hidden');
  const nOn = s.players.filter((p) => p.connected).length;
  $('lobbyHint').innerHTML = nOn ? `${nOn} שחקנים מחוברים · את המשחק מתחילים מהמסך הזה: לחצו על הכפתור או על Enter` : 'ממתינים לשחקנים…';
  $('startBtn').style.display = nOn ? '' : 'none';
  $('miniQr').classList.toggle('hidden', inLobby || !joinInfo || (s.phase === 'finished' && s.players.length > 12));   // בטבלת סיום גדולה ה-QR לא מסתיר שורות
  // קוביות
  const dc = $('diceChip');
  if (s.dice && ['question', 'reveal', 'moving', 'effect'].includes(s.phase)) { dc.innerHTML = `${I('dice')} ${s.dice[0]} + ${s.dice[1]} = ${s.dice[0] + s.dice[1]}`; dc.classList.remove('hidden'); } else dc.classList.add('hidden');
  // שאלה
  renderQuestion();
  renderRoulette(s);
  // אפקט
  const ef = $('effect');
  if (s.phase === 'choose') {
    const cp = byId.get(s.turnPlayerId);
    ef.className = 'surprise'; $('effectIcon').innerHTML = I('gift');
    $('effectText').textContent = `${cp ? cp.name : ''} נחת/ה על הפתעה ובוחר/ת בטלפון…`;
    $('effectSub').innerHTML = `<span>${I('road-barrier')} מכשול לשחקן אחר</span><span>${I('rocket')} קפיצה 5 קדימה</span><span>${I('ticket')} פטור משאלה בתור הבא</span><span>${I('repeat')} היפוך סדר התורות</span>`;
    ef.classList.remove('hidden'); ef.dataset.k = '';
  } else if (s.phase === 'effect' && s.effect) {
    $('effectSub').innerHTML = '';
    if (ef.dataset.k !== String(s.banner && s.banner.id)) { ef.className = s.effect.type; ef.dataset.k = String(s.banner && s.banner.id); void ef.offsetWidth; }
    $('effectIcon').innerHTML = I(s.effect.icon.replace(/^fa-/, '')); $('effectText').textContent = s.effect.text; ef.classList.remove('hidden');
  } else { ef.classList.add('hidden'); ef.dataset.k = ''; }
  // ניצחון
  const w = $('winner');
  if (s.phase === 'finished') {
    const win = byId.get(s.winnerId);
    $('winName').textContent = win ? win.name : '';
    $('winBoard').innerHTML = standingsTable(s.standings || [], s.board.len - 1);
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
  if (!show) { lastQId = null; return; }
  const cur = s.players.find((p) => p.id === s.turnPlayerId);
  $('qWho').innerHTML = q.challenge ? `${I('skull-crossbones')} מלכודת אתגר – ${esc(cur ? cur.name : '')} חייב/ת לענות נכון כדי להינצל` : `${I('circle-question')} השאלה של ${esc(cur ? cur.name : '')}`;
  box.classList.toggle('challenge', !!q.challenge);
  $('qText').textContent = q.text;
  const a = q.audience, total = a.counts ? a.counts.reduce((x, y) => x + y, 0) : 0;
  $('qOptions').innerHTML = q.options.map((o, i) => {
    let cls = '';
    if (q.hidden.includes(i)) cls += ' hide';
    if (q.revealed) { if (i === q.correct) cls += ' right pulse'; else if (i === q.chosen) cls += ' wrong'; }
    const pct = total ? Math.round((a.counts[i] / total) * 100) : 0;
    return `<div class="opt${cls}"><div class="bar" style="width:${a.counts ? pct : 0}%"></div>
      <span class="letter" style="background:${LCOL[i]}">${LETTERS[i]}</span><span class="txt">${esc(o)}</span>
      ${a.counts ? `<span class="cnt">${L(a.counts[i])} ${I('users')} · ${L(pct + '%')}</span>` : ''}</div>`;
  }).join('');
  let st = '';
  if (a.state === 'open') st = `${I('users')} הקהל מצביע בטלפונים… ${L(a.voted + '/' + a.eligible)}`;
  else if (q.revealed && q.chosen === -1) st = I('clock') + ' נגמר הזמן!';
  else if (q.hidden.length) st = I('scissors') + ' 50:50 – נשארו שתי תשובות';
  $('qStatus').innerHTML = st;
}
let lastQId = null;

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
  if (!q || S.phase !== 'question') { bar.style.transform = 'scaleX(1)'; num.textContent = ''; return; }
  const a = q.audience;
  if (a.state === 'open') {
    const left = Math.max(0, a.endsAt - nowS()) / 1000;
    bar.style.transform = `scaleX(${left / 15})`; num.textContent = `הצבעת קהל ${Math.ceil(left)}`; bar.classList.remove('low'); return;
  }
  if (!q.deadline) return;
  const left = Math.max(0, q.deadline - nowS()) / 1000;
  bar.style.transform = `scaleX(${Math.min(1, left / 30)})`; num.textContent = Math.ceil(left);
  bar.classList.toggle('low', left < 8);
}

// ======================= לולאת רינדור =======================
const focus = new THREE.Vector3(), tgt = new THREE.Vector3(), centerV = new THREE.Vector3();
let zoom = 0, camAng = 0.6, camTargetY = 5, camR = 33, viewY = 0, last = performance.now();
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
const baseR = () => Math.max(geo.R * 3.2, geo.H * 3.6) * (innerWidth / innerHeight < 1.5 ? 1.2 : 1);
addEventListener('resize', resize); resize();

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const time = now / 1000;
  // תנועת דמויות
  let leaderPos = 0, activeT = null;
  // קבוצות לפי משבצת (פעם אחת בכל פריימ), ומי המובילים – לפי זה מסדרים כלים ומציגים שמות כשיש הרבה שחקנים
  const groups = new Map();
  for (const t of tokens.values()) { const key = Math.round(t.shown); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t); }
  const many = tokens.size > 12;
  const leaders = new Set(many ? [...tokens.entries()].sort((a, b) => b[1].shown - a[1].shown).slice(0, 5).map((e) => e[0]) : []);
  for (const [id, t] of tokens) {
    // הגנה: אורך הלוח משתנה בין משחקים, ולכן אף כלי לא יכול להיות מחוץ למסלול
    const target = Math.max(0, Math.min(N - 1, t.target ?? 0));
    if (t.shown > N - 1) t.shown = N - 1;
    const diff = target - t.shown;
    const before = t.shown, wasMoving = !!t.moving;
    if (Math.abs(diff) > 0.001) { t.shown += Math.sign(diff) * Math.min(Math.abs(diff), dt * 2.6); t.moving = true; if (!wasMoving) t.moveFrom = before; } else { t.shown = target; t.moving = false; }
    const idx = Math.round(t.shown);
    if (t.moving && idx !== t.lastIdx && tileMeshes[idx]) tileMeshes[idx].userData.pulse = 1;
    t.lastIdx = idx;
    const lo = Math.floor(t.shown), hi = Math.min(N - 1, lo + 1), f = t.shown - lo;
    const A = path[Math.max(0, lo)], B = path[hi];
    const same = groups.get(Math.round(t.shown)) || [t];
    const k = same.indexOf(t);
    // עד 6 כלים על משבצת: טבעת; יותר: פריסת "חמנייה" שמתפזרת על פני המשבצת ושכנותיה
    const off = same.length <= 1 ? 0 : same.length <= 6 ? 0.75 : Math.min(3.1, 0.42 * Math.sqrt(k + 1) * 1.15);
    const ang = same.length <= 6 ? (k / Math.max(1, same.length)) * 6.28 : k * 2.39996;
    t.hop += ((t.moving ? 1 : 0) - t.hop) * Math.min(1, dt * 10);
    const hopY = t.moving ? Math.abs(Math.sin(f * Math.PI)) * .7 : 0;
    t.group.position.set(A.x + (B.x - A.x) * f + Math.cos(ang) * off, A.y + (B.y - A.y) * f + .3 + hopY, A.z + (B.z - A.z) * f + Math.sin(ang) * off);
    t.group.rotation.y = Math.atan2(camera.position.x - t.group.position.x, camera.position.z - t.group.position.z);
    t.flame.scale.set(.7 + Math.sin(time * 14 + id) * .08, 1.5 + Math.sin(time * 11 + id) * .2, .7);
    const isActive = S && S.turnPlayerId === id && S.phase !== 'lobby' && S.phase !== 'finished';
    t.group.scale.setScalar(many ? 0.78 : 1);
    t.label.visible = !many || isActive || leaders.has(id);
    t.glow.visible = isActive; if (isActive) { t.glow.rotation.z = time * 2; t.glow.scale.setScalar(1 + Math.sin(time * 5) * .1); t.group.position.y += Math.abs(Math.sin(time * 3)) * .12; activeT = t; }
        leaderPos = Math.max(leaderPos, t.shown);
  }
  tileMeshes.forEach((m) => { if (m.userData.pulse > 0) { m.userData.pulse = Math.max(0, m.userData.pulse - dt * 2.5); m.position.y = m.userData.baseY + m.userData.pulse * .45; } });
  const chip = $('stepChip');
  if (activeT && activeT.moving && S && S.phase === 'moving') {
    const total = Math.round(Math.abs(activeT.target - activeT.moveFrom)), done = Math.min(total, Math.round(Math.abs(activeT.shown - activeT.moveFrom)));
    chip.innerHTML = `${I('shoe-prints')} ${L(done + ' / ' + total)} ${activeT.target >= activeT.moveFrom ? 'קדימה' : 'אחורה'}`; chip.classList.remove('hidden');
  } else chip.classList.add('hidden');
  // נרות במנורה המרכזית לפי ההתקדמות של המוביל
  const lit = !S || S.phase === 'lobby' ? 9 : Math.min(9, 1 + Math.floor((leaderPos / Math.max(1, N - 1)) * 8));
  if (centerDisc) centerDisc.rotation.y = time * .6;
  itemMeshes.forEach((m) => { m.rotation.y = time * 1.2 + m.userData.ph; m.position.y = m.userData.baseY + 0.12 + Math.sin(time * 2 + m.userData.ph) * 0.1; });
  flames.forEach((f, i) => { const order = i === 4 ? 0 : (i < 4 ? i + 1 : i); f.visible = order < lit || (S && S.phase === 'finished'); f.scale.y = 1.5 + Math.sin(time * 12 + i) * .25; });

  // מצלמה: זום-אין על השחקן בזמן שהוא מתקדם, וזום-אאוט לתצוגת הלוח בין התורות
  const q = S && S.question;
  const zoomWant = activeT && S && (S.phase === 'moving' || S.phase === 'effect' || (S.phase === 'reveal' && q && q.chosen === q.correct)) ? 1 : 0;
  zoom += (zoomWant - zoom) * Math.min(1, dt * (zoomWant ? 1.8 : 1.2));
  let wantAng, wantY = geo.H * 0.47, wantR = baseR();
  if (activeT && S.phase !== 'finished') {
    const p = activeT.group.position;
    wantAng = Math.atan2(p.z, p.x); wantY = geo.H * 0.25 + p.y * .55; wantR = baseR() * 0.91;
    focus.lerp(p, Math.min(1, dt * 7));
  } else { wantAng = camAng + dt * .12; }
  let d = wantAng - camAng; d = Math.atan2(Math.sin(d), Math.cos(d));
  camAng += d * Math.min(1, dt * (activeT ? 1.1 + zoom * 3.5 : 1));
  camTargetY += (wantY - camTargetY) * Math.min(1, dt * 1.5);
  camR += ((wantR) - camR) * Math.min(1, dt);
  centerV.set(0, camTargetY - 0.5, 0);
  tgt.copy(centerV).lerp(focus, zoom);
  const hOff = geo.R * 1.1 + 0.5, dist = camR + (17 - camR) * zoom, hgt = hOff + (8 - hOff) * zoom;
  camera.position.set(tgt.x + Math.cos(camAng) * dist, tgt.y + hgt, tgt.z + Math.sin(camAng) * dist);
  camera.lookAt(tgt);
  const wantView = S && ['question', 'reveal'].includes(S.phase) ? innerHeight * 0.1 : 0;
  viewY += (wantView - viewY) * Math.min(1, dt * 3);
  camera.setViewOffset(innerWidth, innerHeight, 0, viewY, innerWidth, innerHeight);

  updateDice(now);
  if (rollAnim && now - rollAnim.t0 > 3300) dice.visible = false;
  spark.rotation.y += dt * .02;
  tickTimer();
  frameRoulette();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ======================= עזרים =======================
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function confetti() {
  const em = ['star', 'menorah', 'cookie', 'fire-flame-curved', 'trophy', 'gift'], col = ['#ffd23f', '#5dffa0', '#6f9bff', '#ff7b7b', '#ff9d00', '#d98bff'];
  for (let i = 0; i < 70; i++) {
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
const togglePause = () => { if (S && canControl) sendWs({ t: S.onHold ? 'resume' : 'pause' }); };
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
    card('qrcode', 'מצטרפים', ['סורקים את הקוד במצלמת הטלפון.', 'לחיצה על השם למעלה בטלפון – משנה אותו.']),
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
addEventListener('keydown', (e) => {
  if (guideOpen()) { if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Enter' || e.key === 'h' || e.key === 'H' || e.key === '?') { e.preventDefault(); closeGuide(); } return; }
  if (e.key === 'h' || e.key === 'H' || e.key === '?') { openGuide(); return; }
  if (S && S.onHold && (e.key === 'Enter' || e.key === 'p' || e.key === 'P' || e.key === 'פ')) { sendWs({ t: 'resume' }); return; }
  if ((e.key === 'p' || e.key === 'P' || e.key === 'פ') && S && !S.onHold) { togglePause(); return; }
  if (confirmOpen()) {
    if (e.key === 'Enter') { closeConfirm(); sendWs({ t: 'lobby' }); }
    else if (e.key === 'Escape' || e.key === 'Backspace') closeConfirm();
    return;
  }
  if ((e.key === 'Escape' || e.key === 'm' || e.key === 'M') && S && S.phase !== 'lobby') { openConfirm(); return; }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && S && S.phase === 'lobby' && S.themes && canControl) {
    const ids = S.themes.map((t) => t.id), i = ids.indexOf(S.theme.id);
    const n = (i + (e.key === 'ArrowLeft' ? 1 : -1) + ids.length) % ids.length;   // RTL: שמאלה = הבא
    sendWs({ t: 'theme', id: ids[n] }); return;
  }
  if (e.key === 'Enter' && S) { if (S.phase === 'lobby') sendWs({ t: 'start' }); else if (S.phase === 'finished') sendWs({ t: 'restart' }); }
  if (e.key === 'f' || e.key === 'F') document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
});

fetch('/api/join-info').then((r) => r.json()).then((j) => {
  joinInfo = j; $('qrBig').innerHTML = j.svg; $('miniQrImg').innerHTML = j.svg; $('joinUrl').textContent = j.url;
  if (S) renderHud(S);
});

document.fonts.load('900 1em "Font Awesome 7 Free"').then(() => { fontsOk = true; if (S) { boardId = null; onState(S); } });
connect();
requestAnimationFrame(frame);
window.__tv = { get S() { return S; }, tokens, camera, scene };
