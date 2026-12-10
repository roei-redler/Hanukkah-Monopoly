# מונופול חנוכה

משחק מונופול חנוכה תלת-מימדי: המסך הגדול (טלוויזיה) מציג את הלוח, והשחקנים משחקים מהטלפון אחרי סריקת QR.
Node.js + WebSocket + Three.js + PostgreSQL. האתר פתוח לכולם – בלי סיסמאות והרשמה.

## פריסה ב-Coolify (שרת לינוקס)
1. העלו את התיקייה למאגר Git (GitHub/GitLab) שה-Coolify שלכם מחובר אליו.
2. ב-Coolify: **Project > New Resource > Git Repository**, בחרו את המאגר ואת ה-**Build Pack = Docker Compose** (קובץ: `/docker-compose.yaml`).
3. ה-proxy בשרת הוא Caddy: ה-app מצטרף לרשת `coolify` (כבר מוגדר ב-compose), ובקובץ `/home/ubuntu/stack/sites/monopoly.caddy` מוסיפים:
   ```
   monopoly.{$DOMAIN} {
     reverse_proxy hanukkah-monopoly:3000
   }
   ```
   ואז טוענים מחדש את Caddy. בלי authelia/Basic Auth – כך האתר נגיש לכולם.
4. **Deploy.** מסד הנתונים (`db`, Postgres 16) נוצר אוטומטית עם סיסמה פנימית, ללא חשיפה לרשת החיצונית, והטבלאות והשאלות נזרעות בעליית השרת.

משתני סביבה (אופציונלי): `GAME_MINUTES` (ברירת מחדל 30), `PUBLIC_URL` (אם ה-QR צריך להצביע לכתובת אחרת).

## שימוש
- בטלוויזיה/מחשב פותחים את כתובת האתר (`/`). מקש `F` = מסך מלא, `Enter` = התחלה.
- שחקנים סורקים את ה-QR (`/play`). השחקן הראשון הוא המארח (כתר) ומתחיל מהטלפון.
- חזרה למשחק: מי שיצא וחזר מקבל כפתור "המשך מהיכן שעצרת". ה-QR מוצג תמיד בפינת המסך.

## הרצה מקומית
```
npm install
DATABASE_URL=postgres://... npm start     # בלי DATABASE_URL המשחק עובד בזיכרון בלבד
npm test                                  # בדיקת עשן מקצה לקצה (pg-mem)
```
שאלות נוספות: להוסיף שורות לטבלה `questions` (`options` = מערך JSON, האפשרות הראשונה היא הנכונה).

## פריסה אוטומטית
דחיפה לענף `main` מפעילה פריסה מחדש ב-Coolify דרך Webhook של GitHub.
