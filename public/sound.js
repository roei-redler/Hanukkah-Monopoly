// מנוע הצלילים של הטלפון. הכול מסונתז בדפדפן (Web Audio) – בלי קבצים להורדה.
// לכל צליל עדיפות: צליל חשוב (מלכודת, ניצחון) לא נקטע על ידי צליל פחות חשוב, ושני צלילים שווים לא מתערבבים.
(() => {
  'use strict';
  const KEY = 'hm_muted';
  let ac = null, master = null, echo = null, cur = null;
  let muted = false; try { muted = localStorage.getItem(KEY) === '1'; } catch { /* מצב פרטי */ }
  const listeners = [];
  const notify = () => listeners.forEach((f) => f());

  function init() {
    if (ac) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { ac = new AC(); } catch { return; }
    build(ac); ac.onstatechange = notify;
  }
  function build(ctx) {
    master = ctx.createGain(); master.gain.value = .8;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = .004; comp.release.value = .18;
    master.connect(comp); comp.connect(ctx.destination);
    // הד קצר ורך שנותן תחושת חלל
    echo = ctx.createGain(); echo.gain.value = .22;
    const d = ctx.createDelay(.5), fb = ctx.createGain(), lp = ctx.createBiquadFilter();
    d.delayTime.value = .17; fb.gain.value = .3; lp.type = 'lowpass'; lp.frequency.value = 2600;
    echo.connect(d); d.connect(lp); lp.connect(master); lp.connect(fb); fb.connect(d);
  }
  // דפדפנים מרשים צליל רק אחרי נגיעה. באייפון pointerdown לא מספיק – צריך גם touchend/click.
  // 'interrupted' הוא מצב של אייפון אחרי שיחה או נעילת מסך.
  function unlock() { init(); if (ac && ac.state !== 'running') ac.resume().catch(() => {}); }
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach((e) => addEventListener(e, unlock, { passive: true }));

  // ---------- כלי נגינה ----------
  const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  const hz = (n) => { if (typeof n === 'number') return n; const m = /^([A-G][#b]?)(\d)$/.exec(n); return 440 * Math.pow(2, (NOTE[m[1]] + (m[2] - 4) * 12 - 9) / 12); };
  // out = { ctx, bus, t0 }
  function env(o, t, dur, vol, attack) {
    const g = o.ctx.createGain(), T = o.t0 + t;
    g.gain.setValueAtTime(.0001, T); g.gain.exponentialRampToValueAtTime(vol, T + attack); g.gain.exponentialRampToValueAtTime(.0001, T + Math.max(dur, attack + .02));
    g.connect(o.bus); return g;
  }
  function osc(o, type, f, t, dur, vol, { attack = .006, to, cut, detune = 0 } = {}) {
    const x = o.ctx.createOscillator(), g = env(o, t, dur, vol, attack), T = o.t0 + t;
    x.type = type; x.detune.value = detune; x.frequency.setValueAtTime(f, T); if (to) x.frequency.exponentialRampToValueAtTime(to, T + dur);
    if (cut) { const lp = o.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(cut, T); lp.frequency.exponentialRampToValueAtTime(Math.max(200, cut * .35), T + dur); x.connect(lp); lp.connect(g); } else x.connect(g);
    x.start(T); x.stop(T + dur + .04); o.end = Math.max(o.end || 0, t + dur);
  }
  const bell = (o, n, t, dur = .9, v = .3) => { const f = hz(n); osc(o, 'sine', f, t, dur, v); osc(o, 'sine', f * 2, t, dur * .6, v * .3); osc(o, 'sine', f * 3.01, t, dur * .3, v * .14); };
  const mallet = (o, n, t, dur = .32, v = .34) => { const f = hz(n); osc(o, 'triangle', f, t, dur, v, { attack: .003 }); osc(o, 'sine', f * 4, t, .07, v * .3, { attack: .002 }); };
  const brass = (o, n, t, dur = .3, v = .15) => { const f = hz(n); for (const d of [-6, 6]) osc(o, 'sawtooth', f, t, dur, v, { attack: .025, cut: 2600, detune: d }); };
  const bass = (o, n, t, dur = .35, v = .3) => osc(o, 'triangle', hz(n), t, dur, v, { attack: .01 });
  function noise(o, t, dur, vol, freq, q = 1.2) {
    const len = Math.max(1, Math.floor(o.ctx.sampleRate * dur)), b = o.ctx.createBuffer(1, len, o.ctx.sampleRate), a = b.getChannelData(0);
    for (let i = 0; i < len; i++) a[i] = Math.random() * 2 - 1;
    const s = o.ctx.createBufferSource(), bp = o.ctx.createBiquadFilter(); s.buffer = b; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
    s.connect(bp); bp.connect(env(o, t, dur, vol, .002)); s.start(o.t0 + t); o.end = Math.max(o.end || 0, t + dur);
  }
  // מנגינה: [[תו, אורך בפעימות], ...]
  function tune(o, notes, beat, play, t = 0) { for (const [n, len] of notes) { if (n) play(o, n, t, len * beat); t += len * beat; } return t; }

  // מנגינת פתיחה לכל נושא. חנוכה: הפתיחה של "מעוז צור" (לחן עממי). השאר: מנגינות מקוריות באווירת החג.
  const JINGLE = {
    hanukkah: { beat: .3, tune: [['C5', 1], ['G4', 1], ['C5', 1], ['F5', 1], ['E5', 1], ['D5', 1], ['C5', 2]], bass: [['C3', 2], ['F3', 2], ['G3', 2], ['C3', 2]] },
    purim: { beat: .16, tune: [['E5', 1], ['F5', 1], ['G#5', 1], ['A5', 1], ['G#5', 1], ['F5', 1], ['E5', 2], ['D5', 1], ['F5', 1], ['E5', 1], ['D5', 1], ['E5', 3]], bass: [['E3', 2], ['E3', 2], ['F3', 2], ['E3', 2], ['D3', 2], ['D3', 2], ['E3', 3]] },
    pesach: { beat: .2, tune: [['D5', 1], ['F5', 1], ['A5', 2], ['G5', 1], ['F5', 1], ['E5', 2], ['F5', 1], ['E5', 1], ['D5', 3]], bass: [['D3', 4], ['A2', 4], ['A2', 2], ['D3', 3]] },
    trivia: { beat: .15, tune: [['C5', 1], ['E5', 1], ['G5', 1], ['C6', 2], ['A5', 1], ['G5', 2], ['E5', 1], ['F5', 1], ['D5', 1], ['G5', 1], ['C5', 3]], bass: [['C3', 3], ['F3', 3], ['C3', 3], ['G2', 3], ['C3', 3]] },
    tubishvat: { beat: .19, tune: [['G4', 1], ['B4', 1], ['D5', 1], ['G5', 2], ['E5', 1], ['D5', 2], ['B4', 1], ['A4', 1], ['G4', 3]], bass: [['G3', 3], ['C3', 3], ['D3', 4], ['G2', 3]] }
  };
  const SOUNDS = {
    tap: { prio: 0, dry: true, play: (o) => mallet(o, 'A5', 0, .07, .16) },
    tick: { prio: 1, dry: true, play: (o, left) => { mallet(o, left <= 1 ? 'E6' : left <= 3 ? 'C6' : 'A5', 0, .09, .3); if (left <= 3) mallet(o, 'A5', .14, .07, .16); } },
    start: { prio: 4, play: (o, theme) => { const j = JINGLE[theme] || JINGLE.hanukkah; tune(o, j.tune, j.beat, (x, n, t, d) => { bell(x, n, t, d + .35, .27); mallet(x, n, t, d, .12); }); tune(o, j.bass, j.beat, (x, n, t, d) => bass(x, n, t, d, .24)); } },
    turn: { prio: 2, play: (o) => { ['G5', 'C6', 'E6'].forEach((n, i) => bell(o, n, i * .11, .55, .3)); for (let i = 0; i < 9; i++) noise(o, .5 + i * .075 + Math.random() * .03, .045, .34 * (1 - i / 13), 1700 + Math.random() * 1700, 3); } },
    correct: { prio: 2, play: (o) => { ['C5', 'E5', 'G5', 'C6'].forEach((n, i) => { mallet(o, n, i * .08, .3, .3); bell(o, n, i * .08, .6, .16); }); bell(o, 'E6', .34, .8, .2); bass(o, 'C3', 0, .5); } },
    wrong: { prio: 2, play: (o) => { brass(o, 'Eb4', 0, .22, .13); brass(o, 'D4', .24, .22, .13); brass(o, 'C#4', .48, .55, .13); bass(o, 'A2', .48, .6, .28); } },
    vote: { prio: 1, play: (o) => { bell(o, 'E5', 0, .4, .28); bell(o, 'A5', .13, .4, .28); bell(o, 'E5', .32, .4, .22); bell(o, 'A5', .45, .7, .26); } },
    collect: { prio: 2, play: (o) => ['E5', 'G5', 'B5', 'E6', 'G6'].forEach((n, i) => bell(o, n, i * .06, .5, .22)) },
    surprise: { prio: 3, play: (o) => { ['C5', 'E5', 'G5', 'B5', 'D6', 'G6'].forEach((n, i) => bell(o, n, i * .07, .8, .22)); ['C5', 'E5', 'G5'].forEach((n) => brass(o, n, .46, .5, .06)); bass(o, 'C3', .46, .6); } },
    trap: { prio: 3, play: (o) => { osc(o, 'sawtooth', 620, 0, .7, .2, { to: 90, cut: 2400 }); noise(o, .68, .3, .5, 220, .8); bass(o, 'D2', .68, .7, .4); brass(o, 'D4', .72, .7, .09); brass(o, 'G#4', .72, .7, .09); } },
    skip: { prio: 3, play: (o) => { [['Bb4', 0, .26], ['A4', .28, .26], ['Ab4', .56, .26]].forEach(([n, t, d]) => brass(o, n, t, d, .15)); osc(o, 'sawtooth', hz('G4'), .84, .95, .2, { to: hz('E4'), cut: 2000, attack: .03 }); bass(o, 'C3', .84, .9, .28); } },
    steps: { prio: 1, play: (o, delta) => { const up = ['C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6', 'E6', 'G6', 'A6', 'C7', 'D7'], n = Math.min(12, Math.abs(delta)); for (let i = 0; i < n; i++) mallet(o, delta > 0 ? up[i] : up[Math.max(0, n - 1 - i)], i * .385, .16, .2); } },
    win: { prio: 4, play: (o) => {
      const t = tune(o, [['G4', 1], ['C5', 1], ['E5', 1], ['G5', 2], ['E5', 1], ['G5', 4]], .15, (x, n, a, d) => { brass(x, n, a, d + .05, .13); bell(x, n, a, d + .3, .16); });
      ['C5', 'E5', 'G5', 'C6'].forEach((n) => { brass(o, n, t, 1.3, .06); bell(o, n, t, 1.6, .12); });
      ['C6', 'E6', 'G6', 'C7', 'G6', 'E6', 'C7'].forEach((n, i) => bell(o, n, t + .15 + i * .11, .6, .12)); tune(o, [['C3', 3], ['G2', 3], ['G2', 4], ['C3', 8]], .15, (x, n, a, d) => bass(x, n, a, d, .28)); } },
    end: { prio: 4, play: (o) => { [['E5', 0], ['D5', .2], ['C5', .4], ['G4', .6], ['C5', .85]].forEach(([n, t], i) => bell(o, n, t, i === 4 ? 1.2 : .5, .26)); bass(o, 'F3', 0, .5); bass(o, 'C3', .85, 1); } }
  };

  function render(ctx, name, arg, t0) {   // בונה צליל על ctx כלשהו (גם לבדיקות אופליין)
    const s = SOUNDS[name], bus = ctx.createGain(); bus.connect(master); if (!s.dry) bus.connect(echo);
    const o = { ctx, bus, t0, end: 0 }; s.play(o, arg); return o;
  }
  function play(name, arg, delay = 0) {
    const s = SOUNDS[name];
    if (!s || muted || document.hidden || !ac || ac.state !== 'running') return false;   // לא צוברים צלילים שיתפרצו יחד אחר כך
    const now = ac.currentTime;
    const layer = s.prio === 0;
    if (!layer && cur && now < cur.until) {
      if (cur.prio > s.prio) return false;
      cur.bus.gain.setTargetAtTime(.0001, now, .02);
    }
    const o = render(ac, name, arg, now + .02 + delay);
    if (!layer) cur = { bus: o.bus, prio: s.prio, until: now + delay + o.end };
    setTimeout(() => o.bus.disconnect(), (delay + o.end + 1) * 1000);
    return true;
  }
  window.HMSound = {
    play, unlock,
    // כמה שניות נשארו לצליל הנוכחי (כדי לתזמן את הבא אחריו)
    remaining: () => (cur && ac ? Math.max(0, cur.until - ac.currentTime) : 0),
    get muted() { return muted; }, get ready() { return !!ac && ac.state === 'running'; },
    setMuted(v) { muted = !!v; try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* */ } if (muted && cur && ac) { cur.bus.gain.setTargetAtTime(.0001, ac.currentTime, .02); cur = null; } notify(); },
    onChange: (f) => listeners.push(f),
    names: Object.keys(SOUNDS),
    // לבדיקות: מרנדר צליל לזיכרון ומחזיר עוצמת שיא ואורך
    async measure(name, arg) {
      const keep = [master, echo], ctx = new OfflineAudioContext(1, 44100 * 7, 44100); build(ctx);
      const o = render(ctx, name, arg, .02); [master, echo] = keep;
      const a = (await ctx.startRendering()).getChannelData(0); let peak = 0, last = 0, sum = 0;
      for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (!(v >= 0)) return { bad: true }; if (v > peak) peak = v; if (v > .003) last = i; sum += v * v; }
      return { peak: +peak.toFixed(2), rms: +Math.sqrt(sum / Math.max(1, last)).toFixed(3), sec: +(last / 44100).toFixed(2), planned: +o.end.toFixed(2) };
    }
  };
})();
