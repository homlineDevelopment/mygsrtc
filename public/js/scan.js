// QR reading in the browser (live camera on HTTPS, photo fallback anywhere).
// The decoded link is only used to extract the token; we always open /a/<token> on THIS server,
// and the server still validates token, expiry, session and duplicates.
(function () {
  var card = document.getElementById('scanCard');
  if (!card) return;
  var canvas = document.getElementById('scanCanvas');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  var msg = document.getElementById('scanMsg');
  var busy = document.getElementById('scanBusy');
  var video = document.getElementById('scanVideo');
  var liveBox = document.getElementById('liveBox');
  var startBox = document.getElementById('startBox');
  var startBtn = document.getElementById('startBtn');
  var secureBtn = document.getElementById('secureBtn');
  var secureNote = document.getElementById('secureNote');
  var hint = document.getElementById('liveHint');
  var stream = null, running = false, done = false;

  function fail(t) { busy.hidden = true; msg.textContent = t; msg.hidden = false; }
  function go(data) {
    var m = /\/a\/([A-Za-z0-9_-]{20,})/.exec(data || '');
    if (!m) return false;
    done = true; stop();
    busy.hidden = false; busy.textContent = 'Code found – marking attendance…';
    window.location.href = '/a/' + m[1];
    return true;
  }

  // ---- live camera
  function stop() {
    running = false;
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    video.srcObject = null; liveBox.hidden = true; startBox.hidden = false;
  }
  function tick() {
    if (!running) return;
    if (video.readyState >= 2 && video.videoWidth) {
      var scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      var d = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var r = window.jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' });
      if (r && r.data) {
        if (go(r.data)) return;
        hint.textContent = 'That QR is not an attendance code. Scan the one on the office screen.';
      }
    }
    requestAnimationFrame(tick);
  }
  function start() {
    msg.hidden = true;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then(function (s) {
      stream = s; video.srcObject = s;
      return video.play();
    }).then(function () {
      startBox.hidden = true; liveBox.hidden = false; hint.textContent = 'Point the camera at the QR code…';
      running = true; requestAnimationFrame(tick);
    }).catch(function (e) {
      stop();
      var denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      fail(denied ? 'Camera permission was blocked. Allow the camera for this site in your browser settings, then try again – or use the photo option below.' : 'Could not start the camera. Use the photo option below.');
    });
  }
  document.getElementById('stopBtn').addEventListener('click', stop);

  if (window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    startBtn.hidden = false;
    startBtn.addEventListener('click', start);
  } else {
    // Plain HTTP: browsers block the live camera, so offer the secure address instead.
    var u = card.getAttribute('data-secure-url');
    if (u) { secureBtn.href = u; secureBtn.hidden = false; secureNote.hidden = false; }
  }
  window.addEventListener('pagehide', stop);

  // ---- photo fallback
  var input = document.getElementById('qrPhoto');
  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    msg.hidden = true;
    if (!file) return;
    busy.hidden = false; busy.textContent = 'Reading the code…';
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var found = null;
      [1200, 800, 1600].forEach(function (max) {
        if (found) return;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        var d = ctx.getImageData(0, 0, canvas.width, canvas.height);
        found = window.jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' });
      });
      if (!found) return fail('No QR code found. Move closer, keep the whole code in the picture, and try again.');
      if (!go(found.data)) fail('That QR code is not an attendance code. Scan the one shown on the office screen.');
    };
    img.onerror = function () { URL.revokeObjectURL(url); fail('Could not read that photo. Please try again.'); };
    img.src = url;
    input.value = '';
  });
})();
