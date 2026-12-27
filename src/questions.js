// מאגרי השאלות לפי נושא (id של הנושא ב-src/themes.js). נזרעים למסד הנתונים בהפעלה.
module.exports = {
  hanukkah: require('./questions/hanukkah'),
  purim: require('./questions/purim'),
  pesach: require('./questions/pesach'),
  tubishvat: require('./questions/tubishvat'),
  trivia: require('./questions/trivia')   // כולל תחום ודרגת קושי לכל שאלה
};
