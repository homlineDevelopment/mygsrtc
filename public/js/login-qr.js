// Attendance QR on the sign-in page: opened from the top-corner button, fetched only while open.
(function () {
  var btn = document.getElementById('loginQrBtn');
  var box = document.getElementById('loginQr');
  var img = document.getElementById('loginQrImg');
  var note = document.getElementById('loginQrNote');
  var close = document.getElementById('loginQrClose');
  if (!btn || !box) return;
  var secs = 0, busy = false, timer = null;

  function load() {
    if (busy) return; busy = true;
    fetch('/login/qr.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        busy = false;
        if (!j.active) { img.hidden = true; note.textContent = 'No attendance session is running right now.'; secs = 10; return; }
        img.src = j.image; img.hidden = false; secs = j.nextIn;
        note.innerHTML = 'Scan with your phone camera, then sign in. Refreshes in <b>' + secs + '</b>s.';
      })
      .catch(function () { busy = false; secs = 5; note.textContent = 'Could not load the QR code. Retrying…'; });
  }
  function tick() {
    secs -= 1;
    var b = note.querySelector('b'); if (b) b.textContent = Math.max(secs, 0);
    if (secs <= 0) load();
  }
  function open() {
    box.hidden = false; btn.setAttribute('aria-expanded', 'true');
    note.textContent = 'Loading…'; img.hidden = true;
    load(); timer = setInterval(tick, 1000);
  }
  function shut() {
    box.hidden = true; btn.setAttribute('aria-expanded', 'false');
    clearInterval(timer); timer = null; img.removeAttribute('src');
  }
  btn.addEventListener('click', function () { box.hidden ? open() : shut(); });
  close.addEventListener('click', shut);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !box.hidden) shut(); });
})();
