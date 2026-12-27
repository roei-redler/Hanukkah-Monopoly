(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const I = (n, c = '') => `<i class="fa-solid fa-${n} ${c}"></i>`;          // אייקון Font Awesome
  const L = (x) => `<bdi dir="ltr">${x}</bdi>`;                                 // מספרים/שברים בתוך טקסט RTL
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LETTERS = ['א', 'ב', 'ג', 'ד'], LCOL = ['#3b82f6', '#ef4444', '#22a35a', '#d99a00'];

  // ---------- זיהוי מכשיר ----------
  function randomId() {
    const a = new Uint8Array(18); crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* מצב פרטי */ } }
  function cookie(k, v) {
    if (v === undefined) { const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)')); return m ? m[1] : null; }
    document.cookie = `${k}=${v}; max-age=31536000; path=/; SameSite=Lax`;
  }
  let deviceId = store('hm_device') || cookie('hm_device');
  if (!deviceId || !/^[A-Za-z0-9_-]{16,64}$/.test(deviceId)) deviceId = randomId();
  store('hm_device', deviceId); cookie('hm_device', deviceId);

  // "טביעת אצבע" קלה של המכשיר – נשמרת בשרת לצד המזהה הקבוע
  function fingerprint() {
    const parts = [navigator.userAgent, navigator.platform, navigator.language, screen.width + 'x' + screen.height, screen.colorDepth,
      devicePixelRatio, navigator.hardwareConcurrency, navigator.maxTouchPoints, Intl.DateTimeFormat().resolvedOptions().timeZone].join('|');
    let h = 2166136261;
    for (let i = 0; i < parts.length; i++) { h ^= parts.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  }
  const fp = fingerprint();

  // ---------- צלילים ----------
  const snd = window.HMSound;   // public/sound.js
  const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* */ } };

  // ---------- החדר (המשחק של הטלוויזיה שנסרקה) ----------
  const cleanRoom = (v) => { const c = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return /^[2-9A-HJKMNP-Z]{6}$/.test(c) ? c : null; };
  let room = cleanRoom(new URLSearchParams(location.search).get('r'));

  // ---------- חיבור ----------
  let ws, S = null, you = null, myVote = null, offset = 0, joined = false, wantJoin = false, peekInfo = null, retry = 0;
  let turnT = null, lastTick = 0, lastMsg = 0, reconnectT = null, pickingTarget = false, lastPhaseKey = '', myNameLocal = store('hm_name') || '';
  const send = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));
  const session = (v) => { try { if (v === undefined) return sessionStorage.getItem('hm_in'); sessionStorage.setItem('hm_in', v); } catch { /* */ } return null; };
  const join = () => { joined = true; session(room); send({ t: 'hello', role: 'player', room, deviceId, fp, name: myNameLocal || undefined }); };

  function connect() {
    clearTimeout(reconnectT);
    const sock = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => {
      if (sock !== ws) return sock.close();
      $('conn').classList.remove('off'); retry = 0;
      if (joined) join();                // חיבור מחדש באותו דף – ממשיכים אוטומטית
      else if (room) send({ t: 'peek', deviceId, room });
      else renderCode();
    };
    ws.onclose = () => { if (sock !== ws) return; $('conn').classList.add('off'); clearTimeout(reconnectT); reconnectT = setTimeout(connect, Math.min(4000, 700 + retry++ * 500)); };
    ws.onmessage = (e) => {
      if (sock !== ws) return;           // חיבור ישן שהוחלף
      lastMsg = Date.now();
      const m = JSON.parse(e.data);
      if (m.t === 'peek') return onPeek(m);
      if (m.t === 'init') { you = m.you; return; }
      if (m.t === 'state') { you = m.you ?? you; myVote = m.myVote ?? null; onState(m.s); return; }
      if (m.t === 'toast') return toast(m.text);
      if (m.t === 'error' && m.code === 'room') { joined = false; S = null; return renderCode(m.text); }
      if (m.t === 'error') { joined = false; $('app').__h = null; $('app').innerHTML = `<div class="center"><h2>${I('face-frown')}</h2><p>${esc(m.text)}</p></div>`; return; }
      if (m.t === 'alert') return onAlert(m);
    };
  }

  function onPeek(m) {
    if (joined) return;                  // רק תשובה לבדיקת חיבור
    peekInfo = m;
    if (m.inGame && m.known && session() === room) return join();   // רענון בטעות באמצע משחק – חוזרים ישר פנימה
    if (m.inGame) return renderWelcome();   // משחק בעיצומו – נותנים לבחור להמשיך
    join();
  }

  // אין קוד בכתובת, או שהחדר כבר לא קיים: סריקה מחדש או הקלדת הקוד שעל הטלוויזיה
  function renderCode(msg) {
    $('app').__h = null;
    $('app').innerHTML = `<div class="center"><div style="font-size:64px">${I('qrcode')}</div><h2>הצטרפות למשחק</h2>
      <p class="muted">${esc(msg || 'סרקו את הקוד שעל מסך הטלוויזיה, או הקלידו כאן את קוד המשחק שמופיע בה.')}</p>
      <form id="codeForm"><input id="codeInput" dir="ltr" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="קוד המשחק" aria-label="קוד המשחק">
      <button class="btn gold" type="submit">כניסה</button></form></div>`;
    $('codeForm').onsubmit = (e) => {
      e.preventDefault();
      const c = cleanRoom($('codeInput').value);
      if (!c) return toast('הקוד מורכב מ-6 אותיות ומספרים');
      room = c; history.replaceState(history.state, '', '/play?r=' + c);
      send({ t: 'peek', deviceId, room });
    };
  }

  function renderWelcome() {
    const m = peekInfo;
    $('app').__h = null;
    $('app').innerHTML = m.known
      ? `<div class="center"><div style="font-size:64px">${I('menorah')}</div><h2>ברוך שובך, ${esc(m.name)}!</h2>
         <p class="muted">המשחק עדיין נמשך. אתה/את במשבצת ${L(m.pos)}.</p>
         <button class="btn gold" id="goBtn">${I('play', 'fa-flip-horizontal')} המשך מהיכן שעצרת</button></div>`
      : `<div class="center"><div style="font-size:64px">${I('menorah')}</div><h2>משחק כבר מתקיים</h2>
         <p class="muted">אפשר להצטרף כשחקן חדש – תתחילו מתחילת הלוח.</p>
         <button class="btn gold" id="goBtn">הצטרפות למשחק</button></div>`;
    $('goBtn').onclick = () => { snd.unlock(); join(); };
  }

  // ---------- התראות ----------
  let toastT;
  function toast(text, ms = 2800, icon) { const t = $('toast'); t.innerHTML = (icon ? I(icon) + ' ' : '') + esc(text); t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
  function onAlert(m) {
    if (m.kind === 'skip') { snd.play('skip'); buzz([300, 100, 300, 100, 500]); toast(m.text, 5000, 'skull-crossbones'); }
    else if (m.kind === 'surprise') { snd.play('surprise'); buzz([100, 50, 100]); toast(m.text, 3500, 'gift'); }
    else if (m.kind === 'trap') { snd.play('trap'); buzz([200, 80, 200]); toast(m.text, 4000, 'skull-crossbones'); }
  }

  // ---------- מצב ----------
  function onState(s) {
    const prev = S; S = s; offset = s.now - Date.now();
    if (s.theme) document.title = s.theme.title;
    const me = s.players.find((p) => p.id === you);
    if (me) { $('nameTxt').textContent = me.name; $('dot').style.background = me.color; store('hm_name', me.name); myNameLocal = me.name; }
    const key = s.phase + ':' + s.turnPlayerId + ':' + (s.question ? s.question.id : '') + ':' + s.rollId;
    if (key !== lastPhaseKey) { pickingTarget = false; lastPhaseKey = key; }
    if (me && s.turnPlayerId === you && s.phase === 'rolling' && (!prev || prev.rollId !== s.rollId)) buzz(250);
    if (me && prev) stateSounds(prev, s);
    render();
  }

  // צלילים לפי מה שהשתנה. כל טלפון משמיע בעיקר את האירועים של בעליו, כדי שחדר עם הרבה טלפונים לא יהפוך לרעש
  function stateSounds(p, s) {
    const mine = s.turnPlayerId === you, enter = (ph) => s.phase === ph && p.phase !== ph;
    if (p.phase === 'lobby' && s.phase === 'rolling') snd.play('start', s.theme && s.theme.id);
    if (mine && s.phase === 'rolling' && p.rollId !== s.rollId) { clearTimeout(turnT); turnT = setTimeout(() => snd.play('turn'), snd.remaining() * 1000 + 30); }
    if (enter('finished')) return snd.play(s.winnerId === you ? 'win' : 'end');
    const q = s.question, pq = p.question;
    if (enter('reveal') && q) {
      if (mine) snd.play(q.chosen === q.correct ? 'correct' : 'wrong');
      else if (myVote !== null) snd.play(myVote === q.correct ? 'collect' : 'tap');
    }
    if (!mine && s.phase === 'question' && q && q.audience.state === 'open' && !(pq && pq.audience.state === 'open')) { snd.play('vote'); buzz(120); }
    if (mine && enter('effect') && s.effect && s.effect.type === 'collect') snd.play('collect');
    if (mine && enter('moving')) {
      const a = p.players.find((x) => x.id === you), b = s.players.find((x) => x.id === you);
      if (a && b && a.pos !== b.pos) snd.play('steps', b.pos - a.pos);
    }
  }

  function render() {
    const s = S, app = $('app');
    if (!s) return;
    const me = s.players.find((p) => p.id === you);
    if (!me) return;
    const mine = s.turnPlayerId === you;
    const cur = s.players.find((p) => p.id === s.turnPlayerId);
    armGuard(s);
    $('nameBtn').disabled = inGame();   // שם משנים רק לפני המשחק או אחריו
    if (inGame()) $('nameDlg').classList.add('hidden');
    let h = '';
    const banner = s.banner ? `<div class="bn ${s.banner.kind}">${esc(s.banner.text)}</div>` : '';

    if (s.phase === 'lobby') {
      h = `<div class="card"><h2>${s.theme ? I(s.theme.icon.replace(/^fa-/, '')) : I('hand')} ברוכים הבאים ל${esc(s.theme ? s.theme.title : 'משחק')}!</h2><p class="muted" style="margin:6px 0 10px">השם שלך מופיע למעלה – לחצו עליו כדי לשנות.</p>
        <p style="margin:0 0 8px;font-weight:800">${L(s.players.length)} שחקנים</p>
        <div class="list${s.players.length > 12 ? ' small' : ''}">${s.players.map((p) => `<span class="chip${p.id === you ? ' me' : ''}"><span class="cd" style="background:${p.color}"></span>${esc(p.name)}${p.connected ? '' : ' ' + I('link-slash')}</span>`).join('')}</div></div>
        <div class="bn">${I('tv')} ממתינים שהמשחק יתחיל מהמסך הגדול…</div>`;
    } else if (s.phase === 'finished') {
      const w = s.players.find((p) => p.id === s.winnerId);
      h = `<div class="center"><div style="font-size:80px">${I('trophy')}</div><h2>${w ? esc(w.name) : ''} ניצח/ה!</h2>
        ${w && w.id === you ? '<p>כל הכבוד!</p>' : '<p class="muted">בהצלחה בפעם הבאה…</p>'}</div>
        ${standingsPhone(s)}
        <div class="bn">${I('tv')} משחק חדש יתחיל מהמסך הגדול (אוטומטית בעוד כמה שניות)</div>`;
    } else if (s.onHold) {
      h = `<div class="center"><div style="font-size:70px;color:#ffd23f">${I('pause')}</div><h2>המשחק מושהה</h2><p class="muted">השעון עצר. המשחק ימשיך מהמסך הגדול.</p></div>`;
    } else if (s.phase === 'paused') {
      h = `<div class="center"><div class="spin">${I('menorah')}</div><p>המשחק נטען מחדש…</p></div>`;
    } else {
      h = banner + statusBox(me, mine, cur) + body(me, mine, cur) + `<div class="muted" style="text-align:center">${s.players.length > 8 ? 'מקום ' + L((1 + s.players.filter((p) => p.pos > me.pos).length) + '/' + s.players.length) + ' · ' : ''}משבצת ${L(me.pos + '/' + (s.board.len - 1))} · ${I('users')} ${L(me.lifelines.audience)} ${I('scissors')} ${L(me.lifelines.fifty)} ${I('shuffle')} ${L(me.lifelines.swap || 0)} · ${I('fire-flame-curved')} אלמנטים ${L(me.elements + '/' + s.elementsNeeded)}${me.freePass ? ' · ' + I('ticket') + ' פטור בתור הבא' : ''}${me.skip ? ' · ' + I('forward-step') + ' מדלגים עליך' : ''}${me.slow ? ' · ' + I('hourglass-half') + ' מעוכב/ת – חצי מהקוביות' : ''}${s.dir === -1 ? ' · ' + I('repeat') + ' כיוון הפוך' : ''}</div>`;
    }
    // מציירים מחדש רק כשמשהו השתנה: אחרת עדכון שמגיע באמצע נגיעה "בולע" את הלחיצה, ורשימה נגללת קופצת להתחלה
    if (app.__h === h && app.firstChild) return;
    app.innerHTML = h; app.__h = h;
    wire();
  }

  function standingsPhone(s) {
    const rows = s.standings || [], last = s.board.len - 1;
    return `<div class="card"><h2 style="margin-bottom:8px">${I('ranking-star')} טבלת דירוג</h2><table class="stand"><tr><th>מקום</th><th>שחקן/ית</th><th>משבצת</th><th>נכונות</th></tr>${rows.map((r) =>
      `<tr class="${r.id === you ? 'me' : ''}"><td>${r.place === 1 ? I('trophy') + ' ' : ''}${L(r.place)}</td><td style="text-align:start"><span class="cd" style="background:${r.color}"></span>${esc(r.name)}</td><td>${L(r.pos + '/' + last)}</td><td>${L(r.correct)}</td></tr>`).join('')}</table></div>`;
  }

  function statusBox(me, mine, cur) {
    const s = S;
    if (mine && s.phase === 'rolling') return `<div class="turnbox">${I('dice')} התור שלך! הקוביות נזרקות…</div>`;
    if (mine && s.phase === 'question' && s.question && s.question.challenge) return `<div class="turnbox" style="background:linear-gradient(#ff8a8a,#d63c3c);color:#fff">${I('skull-crossbones')} מלכודת אתגר! ענו נכון כדי להינצל</div>`;
    if (mine && s.phase === 'question') return `<div class="turnbox">התור שלך – ענו נכון כדי להתקדם!</div>`;
    if (!mine && cur) return `<div class="bn">התור של <b>${esc(cur.name)}</b></div>`;
    return '';
  }

  function body(me, mine, cur) {
    const s = S, q = s.question;
    if (s.phase === 'rolling' && s.dice) return `<div class="dice">${I('dice')} ${L(s.dice[0] + ' + ' + s.dice[1] + ' = ' + (s.dice[0] + s.dice[1]))}</div>`;
    if (s.phase === 'choose') return chooseUi(me, mine, cur);
    if (s.phase === 'roulette') return `<div class="card center" style="font-size:20px"><div style="font-size:56px;color:#ff7b7b"><i class="fa-solid fa-circle-notch fa-spin"></i></div>${mine ? 'נפלת למלכודת!' : esc((cur && cur.name) || '') + ' נפל/ה למלכודת!'}<br><span class="muted">הרולטה מסתובבת במסך הגדול…</span></div>`;
    if (s.phase === 'effect' && s.effect) return `<div class="card center" style="font-size:20px"><div style="font-size:56px">${I(s.effect.icon.replace(/^fa-/, ''))}</div>${esc(s.effect.text)}</div>`;
    if (!q || !['question', 'reveal'].includes(s.phase)) return '';
    const a = q.audience, total = a.counts ? a.counts.reduce((x, y) => x + y, 0) : 0;
    const canAnswer = mine && s.phase === 'question' && a.state !== 'open';
    const canVote = !mine && s.phase === 'question' && a.state === 'open' && myVote === null;
    let h = `<div class="timer"><div id="tbar"></div></div>${q.category ? `<div class="qmeta">${esc(q.category)} · <b class="lv${+q.level}">${esc(q.levelName)}</b></div>` : ''}<div class="q">${esc(q.text)}</div>`;
    if (!mine && a.state === 'open') h += `<div class="bn">${I('users')} ${esc(cur.name)} ביקש/ה עזרה – ${myVote === null ? 'מה לדעתך התשובה הנכונה?' : 'ההצבעה שלך נקלטה ' + I('check')}</div>`;
    if (mine && a.state === 'open') h += `<div class="bn">${I('users')} הקהל מצביע… ${L(a.voted + '/' + a.eligible)}</div>`;
    h += '<div class="opts">' + q.options.map((o, i) => {
      let cls = q.hidden.includes(i) ? ' hide' : '';
      if (q.revealed) { if (i === q.correct) cls += ' right'; else if (i === q.chosen) cls += ' wrong'; }
      if (myVote === i && !mine) cls += ' sel';
      const pct = total ? Math.round(a.counts[i] / total * 100) : 0;
      const dis = !(canAnswer || canVote) || q.hidden.includes(i);
      return `<button class="opt${cls}" data-i="${i}" ${dis ? 'disabled' : ''}><div class="bar" style="width:${a.counts ? pct : 0}%"></div>
        <span class="letter" style="background:${LCOL[i]}">${LETTERS[i]}</span><span class="t">${esc(o)}</span>${a.counts ? `<span class="n">${a.counts[i]} (${pct}%)</span>` : ''}</button>`;
    }).join('') + '</div>';
    if (mine && s.phase === 'question') {
      h += `<div class="ll"><button class="btn" data-ll="audience" ${!(me.lifelines.audience > 0) || a.state === 'open' || q.used.audience ? 'disabled' : ''}>${I('users')} שאל את הקהל ${L('(' + me.lifelines.audience + ')')}</button>
        <button class="btn" data-ll="fifty" ${!(me.lifelines.fifty > 0) || a.state === 'open' || q.used.fifty ? 'disabled' : ''}>${I('scissors')} 50:50 ${L('(' + me.lifelines.fifty + ')')}</button>
        <button class="btn" data-ll="swap" ${!(me.lifelines.swap > 0) || a.state === 'open' || q.used.swap ? 'disabled' : ''}>${I('shuffle')} החלף שאלה ${L('(' + (me.lifelines.swap || 0) + ')')}</button></div>`;
    }
    return h;
  }

  function chooseUi(me, mine, cur) {
    const c = S.choice;
    if (!mine) return `<div class="card center"><div style="font-size:56px">${I('gift')}</div>${esc(cur.name)} נחת/ה על משבצת הפתעה ובוחר/ת מה לעשות…</div>`;
    if (pickingTarget) {
      return `<div class="card"><h2 style="margin-bottom:10px">${I('road-barrier')} על מי להטיל מכשול?</h2><p class="muted" style="margin-bottom:10px">התור הבא של השחקן שתבחרו ידולג.</p>
        <div class="opts scroll">${S.players.filter((p) => p.id !== you).map((p) => `<button class="opt" data-target="${p.id}"><span class="letter" style="background:${p.color}"></span><span class="t">${esc(p.name)}</span></button>`).join('')}</div>
        <button class="btn" id="backBtn" style="margin-top:10px">חזרה</button></div><div class="timer"><div id="tbar"></div></div>`;
    }
    const opt = (n, icon, title, desc, off) => `<button class="opt" data-sp="${n}" ${off ? 'disabled' : ''}><span style="font-size:28px;z-index:1;width:40px;text-align:center">${I(icon)}</span><span class="t"><b>${title}</b><br><small>${desc}</small></span></button>`;
    return `<div class="turnbox">${I('gift')} הפתעה! בחרו מה לממש</div><div class="opts">
      ${opt(1, 'road-barrier', 'מכשול לשחקן אחר', 'התור הבא שלו ידולג (הוא יקבל הודעה)', !c.targets.length)}
      ${opt(2, 'rocket', 'קפיצה 5 משבצות קדימה', 'מתקדמים מיד', false)}
      ${opt(3, 'ticket', 'פטור משאלה בתור הבא', 'בתור הבא מתקדמים בלי לענות', false)}
      ${opt(4, 'repeat', 'היפוך סדר התורות', 'בלי תור נוסף – התור עובר לשחקן הקודם', !c.canReverse)}
    </div><div class="timer"><div id="tbar"></div></div>`;
  }

  // הגנה מלחיצה בטעות: כפתור שהופיע ממש עכשיו מתחת לאצבע לא מגיב. לחיצה נספרת רק אם
  // האצבע ירדה על המסך לפחות חצי שנייה אחרי שהכפתורים האלה הופיעו.
  const GUARD_MS = 500;
  let guardKey = '', armedAt = 0, downAt = 0;
  addEventListener('pointerdown', () => { downAt = Date.now(); }, { passive: true, capture: true });
  const deliberate = () => downAt >= armedAt;
  function armGuard(s) {
    const q = s.question, mine = s.turnPlayerId === you;
    const k = [s.phase, mine, s.rollId, q ? q.id + q.audience.state : '', pickingTarget, !!s.onHold].join('|');
    if (k !== guardKey) { guardKey = k; armedAt = Date.now() + GUARD_MS; }
  }
  const inGame = () => !!S && joined && !['lobby', 'finished'].includes(S.phase);

  function wire() {
    const b = (id, fn) => { const e = $(id); if (e) e.onclick = fn; };
    b('backBtn', () => { if (!deliberate()) return; pickingTarget = false; render(); });
    document.querySelectorAll('.opt[data-i]').forEach((e) => e.onclick = () => {
      if (!deliberate()) return;
      const i = +e.dataset.i; snd.play('tap');
      if (S.turnPlayerId === you) send({ t: 'answer', i }); else { myVote = i; send({ t: 'vote', i }); render(); }
      buzz(30);
    });
    document.querySelectorAll('[data-ll]').forEach((e) => e.onclick = () => { if (deliberate()) send({ t: 'lifeline', type: e.dataset.ll }); });
    document.querySelectorAll('[data-sp]').forEach((e) => e.onclick = () => {
      if (!deliberate()) return;
      const n = +e.dataset.sp;
      if (n === 1) { pickingTarget = true; render(); } else send({ t: 'surprise', opt: n });
    });
    document.querySelectorAll('[data-target]').forEach((e) => e.onclick = () => { if (deliberate()) send({ t: 'surprise', opt: 1, target: +e.dataset.target }); });
  }

  // טיימר
  setInterval(() => {
    const bar = $('tbar'); if (!bar || !S) return;
    const now = S.onHold && S.holdAt ? S.holdAt : Date.now() + offset; let frac = 1;   // בזמן השהיה השעון קפוא
    if (S.phase === 'question' && S.question) {
      const a = S.question.audience;
      if (a.state === 'open') frac = Math.max(0, a.endsAt - now) / 15000;
      else if (S.question.deadline) {
        frac = Math.max(0, S.question.deadline - now) / 30000;
        const left = Math.ceil((S.question.deadline - now) / 1000);   // 5 השניות האחרונות – תקתוק, רק למי שעונה
        if (S.turnPlayerId === you && !S.onHold && left >= 1 && left <= 5 && left !== lastTick) snd.play('tick', left);
        lastTick = left;
      }
    } else if (S.phase === 'choose' && S.choice) frac = Math.max(0, S.choice.deadline - now) / 25000;
    bar.style.transform = `scaleX(${Math.min(1, frac)})`;
  }, 250);

  // ---------- השתקה ----------
  const sb = $('soundBtn');
  function drawSound() {
    sb.innerHTML = I(snd.muted ? 'volume-xmark' : snd.ready ? 'volume-high' : 'volume-low');
    sb.classList.toggle('wait', !snd.muted && !snd.ready);   // הדפדפן ממתין לנגיעה ראשונה במסך
    sb.setAttribute('aria-label', snd.muted ? 'הפעלת צלילים' : 'השתקת צלילים');
  }
  let readyAtPress = false, muteAsk = 0;
  sb.addEventListener('pointerdown', () => { readyAtPress = snd.ready; });
  sb.onclick = () => {
    if (!snd.muted && !readyAtPress) { setTimeout(() => snd.play('collect'), 150); return; }   // נגיעה ראשונה רק מפעילה את הצליל
    // באמצע משחק השתקה דורשת לחיצה שנייה, כדי שנגיעה מקרית לא תשתיק את התראת התור
    if (!snd.muted && inGame() && Date.now() - muteAsk > 3000) { muteAsk = Date.now(); return toast('לחצו שוב כדי להשתיק', 2500, 'volume-xmark'); }
    snd.setMuted(!snd.muted); if (!snd.muted) snd.play('collect');
  };
  snd.onChange(drawSound); drawSound();

  // ---------- שינוי שם ----------
  $('nameBtn').onclick = () => {
    const me = S && S.players.find((p) => p.id === you);
    if (!me) return;
    $('nameInput').value = me.name; $('nameDlg').classList.remove('hidden'); setTimeout(() => { $('nameInput').focus(); $('nameInput').select(); }, 50);
  };
  $('nameCancel').onclick = () => $('nameDlg').classList.add('hidden');
  $('nameForm').onsubmit = (e) => {
    e.preventDefault();
    const v = $('nameInput').value.trim();
    if (v) { send({ t: 'rename', name: v }); myNameLocal = v; store('hm_name', v); }
    $('nameDlg').classList.add('hidden');
  };

  // ---------- יציאה בטעות ----------
  // כפתור/מחוות "חזרה" פותחים שאלת אישור במקום לצאת. הדפדפן מכבד את זה רק אחרי נגיעה בדף, ולכן מתקינים בנגיעה.
  let trapped = false, leaving = false;
  function setTrap() { if (trapped || leaving || !joined) return; trapped = true; history.pushState({ hm: 1 }, ''); }
  ['touchend', 'click'].forEach((e) => addEventListener(e, setTrap, { passive: true }));
  addEventListener('popstate', () => {
    if (leaving || !trapped) return;
    trapped = false;
    if (inGame()) $('leaveDlg').classList.remove('hidden');
    else { leaving = true; history.back(); setTimeout(() => { leaving = false; }, 1000); }   // בלובי/בסוף אין מה לאבד
  });
  $('leaveNo').onclick = () => $('leaveDlg').classList.add('hidden');   // הלחיצה עצמה מתקינה מחדש את ההגנה
  $('leaveYes').onclick = (e) => {
    e.stopPropagation(); leaving = true; session(''); $('leaveDlg').classList.add('hidden');
    if (trapped) { trapped = false; history.go(-2); } else history.back();
    // אין דף קודם (נפתח מסריקת QR): מתנתקים ומציגים מסך חזרה
    setTimeout(() => { if (document.hidden) return; leaving = false; joined = false; S = null; you = null; ws.close(); }, 600);
  };
  // רענון או סגירת הלשונית באמצע משחק: שאלת אישור של הדפדפן (נתמך באנדרואיד; באייפון Safari מתעלם)
  addEventListener('beforeunload', (e) => { if (inGame() && !leaving) { e.preventDefault(); e.returnValue = ''; } });
  addEventListener('contextmenu', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });

  // ---------- המסך נשאר דולק בזמן המשחק ----------
  // הדפדפן משחרר את הנעילה לבד כשעוברים לאפליקציה אחרת, ולכן מבקשים שוב בכל חזרה, נגיעה ובדיקה תקופתית.
  // בלובי/בסוף/בהמתנה לחיבור: עד 10 דקות בלי נגיעה, כדי שטלפון שנשכח לא ירוקן את הסוללה.
  const IDLE_MS = 10 * 60000;
  let wake = null, wakeBusy = false, activeAt = Date.now();
  async function keepAwake() {
    if (!('wakeLock' in navigator)) return;
    const playing = S && !S.onHold && !['lobby', 'finished', 'paused'].includes(S.phase);
    if (playing) activeAt = Date.now();
    const want = joined && !!S && !document.hidden && ws && ws.readyState === 1 && Date.now() - activeAt < IDLE_MS;
    if (!want) { if (wake) { const w = wake; wake = null; w.release().catch(() => {}); } return; }
    if (wake || wakeBusy) return;
    wakeBusy = true;
    try { const w = await navigator.wakeLock.request('screen'); wake = w; w.addEventListener('release', () => { if (wake === w) wake = null; }); }
    catch { /* חיסכון בסוללה או דפדפן שדורש נגיעה – ננסה שוב */ }
    wakeBusy = false;
  }
  ['touchend', 'click'].forEach((e) => addEventListener(e, () => { activeAt = Date.now(); keepAwake(); }, { passive: true }));
  document.addEventListener('visibilitychange', keepAwake);
  setInterval(keepAwake, 3000);

  // חזרה לדף אחרי מעבר לאפליקציה אחרת/נעילת מסך
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!ws || ws.readyState > 1) return connect();
    // אחרי נעילת מסך החיבור עלול להיראות פתוח ולהיות מת: בודקים, ואם אין תשובה תוך 2.5 שניות – מתחברים מחדש
    const sock = ws, t0 = Date.now();
    send({ t: 'peek', deviceId, room });
    setTimeout(() => { if (sock === ws && lastMsg < t0) { $('conn').classList.add('off'); connect(); sock.close(); } }, 2500);
  });
  connect();
})();
