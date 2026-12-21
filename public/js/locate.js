// Asks the phone for its position and submits it for the same-location check.
(function () {
  var form = document.getElementById('locForm');
  if (!form) return;
  var busy = document.getElementById('locBusy');
  var msg = document.getElementById('locMsg');
  var secure = document.getElementById('locSecure');
  var retry = document.getElementById('locRetry');

  function fail(text) {
    busy.hidden = true; msg.textContent = text; msg.hidden = false; retry.hidden = false;
  }
  function send(p) {
    busy.textContent = 'Location found – marking attendance…';
    form.elements.lat.value = p.coords.latitude;
    form.elements.lng.value = p.coords.longitude;
    form.elements.acc.value = p.coords.accuracy;
    form.submit();
  }
  function ask() {
    msg.hidden = true; retry.hidden = true; busy.hidden = false;
    busy.textContent = '📍 Checking your location… tap Allow if your phone asks.';
    navigator.geolocation.getCurrentPosition(send, function (e) {
      if (e && e.code === 1) fail('Location permission is blocked. Allow location for this site in your browser settings (lock icon → Permissions), then tap Try again.');
      else if (e && e.code === 3) fail('Your phone took too long to find its location. Move near a window, turn on GPS, then tap Try again.');
      else fail('Your phone could not find its location. Turn on location / GPS, then tap Try again.');
    }, { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
  }

  if (!window.isSecureContext || !navigator.geolocation) {
    busy.hidden = true; secure.hidden = false; return;
  }
  retry.addEventListener('click', ask);
  ask();
})();
