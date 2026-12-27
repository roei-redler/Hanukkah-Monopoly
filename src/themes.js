// נושאי המשחק (חגים/מועדים). כדי להוסיף נושא חדש (למשל יום הולדת):
//  1. מוסיפים כאן אובייקט עם id, שמות, אייקון, צבעים, 6 אלמנטים לאיסוף ונוסחי מלכודות.
//  2. מוסיפים קובץ שאלות ב-src/questions/<id>.js ורושמים אותו ב-src/questions.js.
// {n} בנוסחי המלכודות מוחלף בשם השחקן.

const THEMES = {
  hanukkah: {
    id: 'hanukkah', name: 'חנוכה', title: 'מונופול חנוכה', icon: 'fa-menorah',
    tiles: ['#3a6fe6', '#eaf1ff'], accent: '#ffd23f',
    center: 'menorah',
    elements: {
      menorah: { icon: 'fa-menorah', name: 'חנוכייה' },
      candle: { icon: 'fa-fire-flame-curved', name: 'נר' },
      dreidel: { icon: 'fa-dharmachakra', name: 'סביבון' },
      donut: { icon: 'fa-cookie', name: 'סופגנייה' },
      latke: { icon: 'fa-bread-slice', name: 'לביבה' },
      oil: { icon: 'fa-oil-can', name: 'פך שמן' }
    },
    traps: {
      back3: 'מלכודת! הפילים היווניים דוחפים את {n} 3 משבצות אחורה',
      back5: 'מלכודת עמוקה! {n} נופל/ת לבור ביער מודיעין – 5 משבצות אחורה',
      back8: 'מארב יווני! {n} נסוג/ה 8 משבצות אחורה',
      skip: 'נתקעת בסופגנייה דביקה! {n} מדלג/ת על התור הבא',
      slow: 'השמן נגמר בפתילה – בתור הבא {n} יתקדם/תתקדם רק חצי מהקוביות',
      loseLifeline: 'אנטיוכוס החרים ל{n} גלגל הצלה!',
      loseElements: 'הרוח כיבתה את הנרות – {n} מאבד/ת את כל האלמנטים שנאספו',
      swapLast: 'הסביבון הסתובב לאחור! {n} מחליף/ה מקום עם השחקן האחרון',
      challenge: 'מלכודת אתגר! {n} נלכד/ה בידי היוונים – ענו נכון כדי להינצל, אחרת 4 משבצות אחורה'
    }
  },

  purim: {
    id: 'purim', name: 'פורים', title: 'מונופול פורים', icon: 'fa-masks-theater',
    tiles: ['#8e44ad', '#fbefff'], accent: '#ffcc33',
    center: 'icon',
    elements: {
      mask: { icon: 'fa-masks-theater', name: 'מסכה' },
      crown: { icon: 'fa-crown', name: 'כתר המלכה' },
      scroll: { icon: 'fa-scroll', name: 'מגילת אסתר' },
      gragger: { icon: 'fa-bullhorn', name: 'רעשן' },
      hamantash: { icon: 'fa-cookie', name: 'אוזן המן' },
      gift: { icon: 'fa-gift', name: 'משלוח מנות' }
    },
    traps: {
      back3: 'המן תפס את {n}! חוזרים 3 משבצות אחורה',
      back5: 'גזירת המן! {n} נשלח/ת 5 משבצות אחורה',
      back8: 'זרש הכינה מלכודת – {n} חוזר/ת 8 משבצות אחורה',
      skip: 'בגתן ותרש נעלו את {n} בארמון – מדלגים על התור הבא',
      slow: 'יותר מדי אוזני המן! בתור הבא {n} יתקדם/תתקדם רק חצי מהקוביות',
      loseLifeline: 'המן לקח את טבעת המלך – {n} מאבד/ת גלגל הצלה!',
      loseElements: 'הרעשן נפל ונשבר – {n} מאבד/ת את כל האלמנטים שנאספו',
      swapLast: 'ונהפוך הוא! {n} מחליף/ה מקום עם השחקן האחרון',
      challenge: 'מלכודת אתגר! המן עוצר את {n} בשער – ענו נכון כדי לעבור, אחרת 4 משבצות אחורה'
    }
  },

  pesach: {
    id: 'pesach', name: 'פסח', title: 'מונופול פסח', icon: 'fa-wine-glass',
    tiles: ['#b03a2e', '#fff6e5'], accent: '#ffd23f',
    center: 'icon',
    elements: {
      matzah: { icon: 'fa-bread-slice', name: 'מצה' },
      cup: { icon: 'fa-wine-glass', name: 'כוס של אליהו' },
      haggadah: { icon: 'fa-book-open', name: 'הגדה' },
      afikoman: { icon: 'fa-magnifying-glass', name: 'אפיקומן' },
      plate: { icon: 'fa-utensils', name: 'קערת הסדר' },
      frog: { icon: 'fa-frog', name: 'צפרדע' }
    },
    traps: {
      back3: 'מכת ערוב! {n} בורח/ת 3 משבצות אחורה',
      back5: 'עבודת פרך! פרעה מחזיר את {n} 5 משבצות אחורה',
      back8: 'מרכבות פרעה רודפות אחרי {n} – 8 משבצות אחורה',
      skip: 'מכת חושך! {n} לא רואה כלום ומדלג/ת על התור הבא',
      slow: 'מכת ברד! בתור הבא {n} יתקדם/תתקדם רק חצי מהקוביות',
      loseLifeline: 'ארבה אכל ל{n} גלגל הצלה!',
      loseElements: 'נמצא חמץ בבית! {n} מאבד/ת את כל האלמנטים שנאספו',
      swapLast: 'הים נסגר! {n} מחליף/ה מקום עם השחקן האחרון',
      challenge: 'מלכודת אתגר! נוגשי פרעה עוצרים את {n} – ענו נכון כדי לצאת לחירות, אחרת 4 משבצות אחורה'
    }
  },

  tubishvat: {
    id: 'tubishvat', name: 'ט"ו בשבט', title: 'מונופול ט"ו בשבט', icon: 'fa-tree',
    tiles: ['#2e8b57', '#f1fbe9'], accent: '#ffd23f',
    center: 'icon',
    elements: {
      tree: { icon: 'fa-tree', name: 'עץ' },
      seedling: { icon: 'fa-seedling', name: 'שתיל' },
      leaf: { icon: 'fa-leaf', name: 'עלה' },
      fruit: { icon: 'fa-apple-whole', name: 'פרי' },
      citrus: { icon: 'fa-lemon', name: 'פרי הדר' },
      water: { icon: 'fa-droplet', name: 'טיפת גשם' }
    },
    traps: {
      back3: 'ענף נשבר! {n} נופל/ת 3 משבצות אחורה',
      back5: 'סערת חורף! הרוח עפה את {n} 5 משבצות אחורה',
      back8: 'שיטפון ביער! {n} נסחף/ת 8 משבצות אחורה',
      skip: 'נתקעת בבוץ אחרי הגשם! {n} מדלג/ת על התור הבא',
      slow: 'קרה בלילה! בתור הבא {n} יתקדם/תתקדם רק חצי מהקוביות',
      loseLifeline: 'ציפור חטפה ל{n} גלגל הצלה!',
      loseElements: 'בצורת! {n} מאבד/ת את כל האלמנטים שנאספו',
      swapLast: 'הרוח הפכה כיוון! {n} מחליף/ה מקום עם השחקן האחרון',
      challenge: 'מלכודת אתגר! {n} הסתבך/ה בשורשי עץ – ענו נכון כדי להשתחרר, אחרת 4 משבצות אחורה'
    }
  },

  trivia: {
    id: 'trivia', name: 'טריוויה', title: 'מונופול טריוויה', icon: 'fa-brain',
    tiles: ['#0f766e', '#e8fbf8'], accent: '#ffd23f',
    center: 'icon',
    elements: {
      bulb: { icon: 'fa-lightbulb', name: 'נורת רעיון' },
      book: { icon: 'fa-book', name: 'ספר' },
      atom: { icon: 'fa-atom', name: 'אטום' },
      music: { icon: 'fa-music', name: 'תו מוזיקלי' },
      medal: { icon: 'fa-medal', name: 'מדליה' },
      chip: { icon: 'fa-microchip', name: 'שבב' }
    },
    traps: {
      back3: 'בלבול קטן! {n} חוזר/ת 3 משבצות אחורה',
      back5: 'עובדה שגויה! {n} חוזר/ת 5 משבצות אחורה',
      back8: 'שכחה מוחלטת! {n} חוזר/ת 8 משבצות אחורה',
      skip: 'המוח צריך מנוחה! {n} מדלג/ת על התור הבא',
      slow: 'הסוללה חלשה! בתור הבא {n} יתקדם/תתקדם רק חצי מהקוביות',
      loseLifeline: 'השופט החרים ל{n} גלגל הצלה!',
      loseElements: 'הזיכרון נמחק! {n} מאבד/ת את כל האלמנטים שנאספו',
      swapLast: 'חילופי מוחות! {n} מחליף/ה מקום עם השחקן האחרון',
      challenge: 'מלכודת אתגר! {n} על כיסא החידון – ענו נכון כדי להינצל, אחרת 4 משבצות אחורה'
    }
  }
};

const DEFAULT_THEME = 'hanukkah';
const themeOf = (id) => THEMES[id] || THEMES[DEFAULT_THEME];
const themeList = () => Object.values(THEMES).map(({ id, name, title, icon }) => ({ id, name, title, icon }));

module.exports = { THEMES, DEFAULT_THEME, themeOf, themeList };
