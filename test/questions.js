// בדיקת תקינות וכפילויות במאגר השאלות. נכשל על כפילות ברורה, ומדפיס אזהרה על שאלות דומות.
const ALL = require('../src/questions');

const STOP = new Set(['מה', 'איזה', 'איזו', 'איך', 'כמה', 'מי', 'של', 'את', 'על', 'עם', 'אל', 'הוא', 'היא', 'זה', 'זו', 'לפי', 'באיזה', 'באיזו', 'לאיזה', 'לאיזו', 'האם', 'או', 'גם', 'כי', 'בו', 'בה', 'אלה', 'נהוג', 'לרוב']);
const norm = (s) => String(s).replace(/[\u0591-\u05C7]/g, '').replace(/["'`׳״.,:;!?()\-–"…]/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s) => new Set(norm(s).split(' ').map((w) => w.replace(/^[והבלכמש]{1}(?=.{3,})/, '')).filter((w) => w && !STOP.has(w)));
const jacc = (a, b) => { let i = 0; a.forEach((x) => { if (b.has(x)) i++; }); return i / (a.size + b.size - i || 1); };

let totalFails = 0;
for (const [theme, Q] of Object.entries(ALL)) {
  const fails = [], warns = [];
  Q.forEach(([text, opts], i) => {
    const id = `#${i + 1} "${text.slice(0, 40)}"`;
    if (opts.length !== 4) fails.push(`${id}: צריך בדיוק 4 אפשרויות (יש ${opts.length})`);
    if (new Set(opts.map(norm)).size !== opts.length) fails.push(`${id}: אפשרויות כפולות בתוך השאלה`);
    if (!text.trim().length) fails.push(`${id}: שאלה ריקה`);
  });
  for (let i = 0; i < Q.length; i++) {
    for (let j = i + 1; j < Q.length; j++) {
      const [ta, oa] = Q[i], [tb, ob] = Q[j];
      const a = `#${i + 1} "${ta.slice(0, 45)}"`, b = `#${j + 1} "${tb.slice(0, 45)}"`;
      if (norm(ta) === norm(tb)) { fails.push(`כפילות מדויקת: ${a} = ${b}`); continue; }
      const s = jacc(tokens(ta), tokens(tb));
      const sameAnswer = norm(oa[0]) === norm(ob[0]);
      const sameOptions = [...oa].map(norm).sort().join('|') === [...ob].map(norm).sort().join('|');
      if (s >= 0.6 || (sameOptions)) fails.push(`כפילות: ${a} ~ ${b} (דמיון ${s.toFixed(2)}${sameOptions ? ', אותן אפשרויות' : ''})`);
      else if (s >= 0.4 || (sameAnswer && s >= 0.25)) warns.push(`דומות: ${a} ~ ${b} (דמיון ${s.toFixed(2)}${sameAnswer ? ', אותה תשובה נכונה' : ''})`);
    }
  }
    console.log(`[${theme}] שאלות: ${Q.length}`);
  warns.forEach((w) => console.log(`[${theme}] אזהרה  ` + w));
  fails.forEach((f) => console.error(`[${theme}] כשל   ` + f));
  totalFails += fails.length;
  if (Q.length < 30) { console.error(`[${theme}] כשל   פחות מ-30 שאלות`); totalFails++; }
}
if (totalFails) process.exit(1);
console.log(`PASS: אין כפילויות באף נושא (${Object.keys(ALL).length} נושאים, ${Object.values(ALL).reduce((a, q) => a + q.length, 0)} שאלות)`);
