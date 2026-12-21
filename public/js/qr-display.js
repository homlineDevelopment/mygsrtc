// Full-screen attendance QR: polls the server, which rotates the token every 30-60 s.
(function () {
  var img = document.getElementById('qrImg');
  var timer = document.getElementById('qrTimer');
  var count = document.getElementById('qrCount');
  var bar = document.getElementById('qrBar');
  var host = document.getElementById('qrHost');
  var note = document.getElementById('qrNote');
  if (!img) return;
  var total = Number(img.getAttribute('data-refresh')) || 45;
  var left = 0, busy = false;

  function load() {
    if (busy) return; busy = true;
    fetch('/attendance/qr.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        busy = false;
        if (!j.active) { window.location.reload(); return; }
        img.src = j.image; left = j.nextIn; total = Math.max(total, j.nextIn);
        if (count) count.textContent = j.count;
        if (host) host.textContent = j.host;
        if (note) note.hidden = !/localhost|127\.0\.0\.1/.test(j.host);
      })
      .catch(function () { busy = false; left = 3; });
  }
  setInterval(function () {
    left -= 1;
    if (timer) timer.textContent = Math.max(left, 0);
    if (bar) bar.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';
    if (left <= 0) load();
  }, 1000);
  load();

  // Same-location check: this screen tells the server where the office is (refreshed every few minutes).
  var locState = document.getElementById('qrLocState');
  if (img.getAttribute('data-loc') === '1' && locState) {
    var csrf = document.body.getAttribute('data-csrf');
    var sendLoc = function () {
      if (!navigator.geolocation || !window.isSecureContext) {
        locState.textContent = 'This page is not secure, so the browser cannot share its location. Open the portal at https:// or http://localhost on this PC.';
        return;
      }
      navigator.geolocation.getCurrentPosition(function (p) {
        fetch('/attendance/session/location', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy })
        }).then(function (r) { return r.json(); }).then(function (j) {
          locState.textContent = j.ok ? 'Office location set' + (j.acc ? ' (accuracy about ' + j.acc + ' m).' : '.') + (j.acc > 100 ? ' Accuracy is low: a desktop PC often guesses its position. Use a phone or tablet for this screen, or raise the allowed distance in Settings.' : '') : (j.error || 'Could not save the location.');
        }).catch(function () { locState.textContent = 'Could not save the location. Check the connection.'; });
      }, function (e) {
        locState.textContent = e && e.code === 1
          ? 'Location is blocked for this page. Allow it (lock icon in the address bar), then reload. Staff cannot mark attendance until it is set.'
          : 'This device could not find its location. Staff cannot mark attendance until it is set.';
      }, { enableHighAccuracy: true, timeout: 25000, maximumAge: 60000 });
    };
    sendLoc();
    setInterval(sendLoc, 5 * 60 * 1000);
  }

  var fs = document.getElementById('fsBtn');
  if (fs) fs.addEventListener('click', function () {
    var el = document.getElementById('qrStage');
    if (el.requestFullscreen) el.requestFullscreen();
  });
})();
