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
  // שאלות בתבנית קבועה ("מהי בירת X", "עיר תאומה של X"): ניסוח דומה מותר כשהתשובה שונה
  const TEMPLATE = new Set(['ערים תאומות', 'דגלים', 'מדינות', 'ידע כללי', 'סמלים']);
  for (let i = 0; i < Q.length; i++) {
    for (let j = i + 1; j < Q.length; j++) {
      const [ta, oa] = Q[i], [tb, ob] = Q[j];
      const a = `#${i + 1} "${ta.slice(0, 45)}"`, b = `#${j + 1} "${tb.slice(0, 45)}"`;
      if (norm(ta) === norm(tb)) { fails.push(`כפילות מדויקת: ${a} = ${b}`); continue; }
      const s = jacc(tokens(ta), tokens(tb));
      const sameAnswer = norm(oa[0]) === norm(ob[0]);
      const sameOptions = [...oa].map(norm).sort().join('|') === [...ob].map(norm).sort().join('|');
      const template = Q[i][2] && Q[j][2] && TEMPLATE.has(Q[i][2].category) && TEMPLATE.has(Q[j][2].category) && !sameAnswer;
      if ((s >= 0.6 && !template) || (sameOptions)) fails.push(`כפילות: ${a} ~ ${b} (דמיון ${s.toFixed(2)}${sameOptions ? ', אותן אפשרויות' : ''})`);
      else if (s >= 0.4 || (sameAnswer && s >= 0.25)) warns.push(`דומות: ${a} ~ ${b} (דמיון ${s.toFixed(2)}${sameAnswer ? ', אותה תשובה נכונה' : ''})`);
    }
  }
    console.log(`[${theme}] שאלות: ${Q.length}`);
  warns.forEach((w) => console.log(`[${theme}] אזהרה  ` + w));
  fails.forEach((f) => console.error(`[${theme}] כשל   ` + f));
  totalFails += fails.length;
  if (Q.length < 30) { console.error(`[${theme}] כשל   פחות מ-30 שאלות`); totalFails++; }
}
// טריוויה: מאגר גדול, מאוזן בין תחומים ודרגות, והתשובה הנכונה לא בולטת תמיד כארוכה ביותר
{
  const T = ALL.trivia, by = {}, lv = {};
  T.forEach(([, , m]) => { by[m.category] = (by[m.category] || 0) + 1; lv[m.level] = (lv[m.level] || 0) + 1; });
  console.log('[trivia] תחומים:', JSON.stringify(by), 'דרגות:', JSON.stringify(lv));
  const longest = T.filter(([, o]) => o[0].length > Math.max(...o.slice(1).map((x) => x.length))).length;
  console.log(`[trivia] התשובה הנכונה היא הארוכה ביותר ב-${Math.round(longest / T.length * 100)}% מהשאלות`);
  if (T.length < 300 || Object.keys(by).length !== 17 || Object.values(by).some((n) => n < 25) || Object.keys(lv).length !== 5) { console.error('[trivia] כשל   המאגר קטן או לא מאוזן'); totalFails++; }
  const SRC = require('../docs/trivia-sources.json');
  T.forEach(([t]) => { if (!SRC[t]) { console.error(`[trivia] כשל   אין מקור לשאלה: ${t}`); totalFails++; } });
  Object.keys(SRC).forEach((t) => { if (!T.some((q) => q[0] === t)) { console.error(`[trivia] כשל   מקור לשאלה שלא קיימת: ${t}`); totalFails++; } });
  T.forEach(([t, o]) => { if (t.length > 95 || o.some((x) => x.length > 34)) console.log(`[trivia] אזהרה  ארוך למסך: ${t.length} "${t}"`); });
}
if (totalFails) process.exit(1);
console.log(`PASS: אין כפילויות באף נושא (${Object.keys(ALL).length} נושאים, ${Object.values(ALL).reduce((a, q) => a + q.length, 0)} שאלות)`);
