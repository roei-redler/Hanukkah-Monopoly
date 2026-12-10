// דף אבחון חיבור – נטען מקובץ חיצוני (CSP אוסר סקריפטים מוטבעים)
(function () {
  var rows = document.getElementById('rows');
  function add(id, text) { var d = document.createElement('div'); d.className = 'row wait'; d.id = id; d.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><div>' + text + '<small></small></div>'; rows.appendChild(d); return d; }
  function done(el, ok, note) { el.className = 'row ' + (ok ? 'ok' : 'bad'); el.querySelector('i').className = 'fa-solid ' + (ok ? 'fa-circle-check' : 'fa-circle-xmark'); el.querySelector('small').textContent = note || ''; }
  var r1 = add('r1', 'הדף נטען מהשרת'); done(r1, true, location.href);
  var r2 = add('r2', 'קריאה מאובטחת לשרת (HTTPS)');
  var r3 = add('r3', 'חיבור חי למשחק (WebSocket)');
  var r4 = add('r4', 'קבצי המשחק (JavaScript)');
  fetch('/healthz', { cache: 'no-store' }).then(function (r) { return r.json(); })
    .then(function (j) { done(r2, !!(j && j.ok), 'השרת עונה'); })
    .catch(function (e) { done(r2, false, String(e)); });
  fetch('/play.js', { cache: 'no-store' }).then(function (r) { return r.text().then(function (t) { done(r4, r.ok && t.length > 1000, 'HTTP ' + r.status + ', ' + t.length + ' bytes'); }); })
    .catch(function (e) { done(r4, false, String(e)); });
  try {
    var ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws');
    var t = setTimeout(function () { done(r3, false, 'לא התחבר תוך 8 שניות (ייתכן חסימה של חיבורים חיים ברשת)'); try { ws.close(); } catch (e) {} }, 8000);
    ws.onopen = function () { clearTimeout(t); done(r3, true, 'החיבור נפתח'); ws.close(); };
    ws.onerror = function () { clearTimeout(t); done(r3, false, 'שגיאת חיבור'); };
  } catch (e) { done(r3, false, String(e)); }
  document.getElementById('info').textContent = [
    'UA: ' + navigator.userAgent,
    'screen: ' + screen.width + 'x' + screen.height + ', window: ' + innerWidth + 'x' + innerHeight,
    'online: ' + navigator.onLine,
    'time: ' + new Date().toISOString()
  ].join('\n');
  document.getElementById('info').style.whiteSpace = 'pre-wrap';
})();
