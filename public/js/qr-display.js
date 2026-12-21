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

  var fs = document.getElementById('fsBtn');
  if (fs) fs.addEventListener('click', function () {
    var el = document.getElementById('qrStage');
    if (el.requestFullscreen) el.requestFullscreen();
  });
})();
