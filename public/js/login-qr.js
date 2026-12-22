// Shows the live attendance QR on the sign-in page while an attendance session is running.
(function () {
  var box = document.getElementById('loginQr');
  var img = document.getElementById('loginQrImg');
  var left = document.getElementById('loginQrLeft');
  if (!box || !img) return;
  var secs = 0, busy = false;
  function load() {
    if (busy) return; busy = true;
    fetch('/login/qr.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        busy = false;
        box.hidden = !j.active;
        if (!j.active) { secs = 15; return; }
        img.src = j.image; secs = j.nextIn;
      })
      .catch(function () { busy = false; secs = 5; });
  }
  setInterval(function () {
    secs -= 1;
    if (left) left.textContent = Math.max(secs, 0);
    if (secs <= 0) load();
  }, 1000);
  load();
})();
