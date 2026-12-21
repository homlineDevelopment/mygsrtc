// "My current location": shows this device's live position and how far it is from the office. Nothing is stored.
(function () {
  var box = document.getElementById('myLoc');
  if (!box) return;
  var isAdmin = box.getAttribute('data-role') === 'admin';
  var csrf = document.body.getAttribute('data-csrf');
  var $ = function (id) { return document.getElementById(id); };
  var state = $('mlState'), info = $('mlInfo'), retry = $('mlRetry'), setBtn = $('mlSetOffice'), msg = $('mlMsg');
  var watchId = null, lastPos = null, lastCheck = 0;

  function say(text, cls) { state.className = cls || 'notice'; state.textContent = text; state.hidden = !text; }
  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }

  function showDistance(j) {
    var el = $('mlDist');
    if (!j || !j.ok) { el.textContent = 'Could not work this out.'; return; }
    if (j.office === 'none') { el.textContent = isAdmin ? 'No office location is set yet (start a session on the Attendance QR page, or set a fixed location in Settings).' : 'The office location is not set yet.'; return; }
    var where = j.office === 'fixed' ? 'office' : 'office screen';
    var text = j.dist + ' m from the ' + where;
    if (j.required) text += j.inside ? ' · inside the allowed area (' + j.radius + ' m) ✓' : ' · outside the allowed area (' + j.radius + ' m)';
    else text += ' · location check is off in Settings';
    el.textContent = text;
    el.style.color = j.required ? (j.inside ? '#1b7f4b' : '#b3261e') : '';
  }

  function onPos(p) {
    lastPos = p; retry.hidden = true; say('');
    var c = p.coords;
    info.hidden = false;
    $('mlCoords').textContent = c.latitude.toFixed(5) + ', ' + c.longitude.toFixed(5);
    $('mlMap').href = 'https://www.google.com/maps?q=' + c.latitude + ',' + c.longitude;
    $('mlAcc').textContent = 'about ' + Math.round(c.accuracy) + ' m' + (c.accuracy > 100 ? ' (low – move near a window or turn on GPS)' : '');
    $('mlTime').textContent = new Date().toLocaleTimeString();
    if (setBtn) setBtn.hidden = false;
    var now = Date.now();
    if (now - lastCheck > 15000) { // ask the server how far we are, at most every 15 s
      lastCheck = now;
      post('/location/check', { lat: c.latitude, lng: c.longitude, acc: c.accuracy }).then(showDistance).catch(function () { $('mlDist').textContent = 'Could not reach the server.'; });
    }
  }
  function onErr(e) {
    if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
    retry.hidden = false;
    say(e && e.code === 1
      ? 'Location is blocked for this site. Allow it (lock icon in the address bar → Permissions), then tap Try again.'
      : e && e.code === 3 ? 'Your device took too long to find its location. Move near a window or turn on GPS, then tap Try again.'
      : 'Your device could not find its location. Turn on location / GPS, then tap Try again.', 'alert err');
  }
  function start() {
    if (!window.isSecureContext || !navigator.geolocation) {
      say('Your browser only shares location on a secure (HTTPS) page. Open the portal at its https:// address (or http://localhost on this PC).', 'alert err');
      return;
    }
    say('Finding your location… tap Allow if the browser asks.');
    watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  }

  retry.addEventListener('click', start);
  if (setBtn) setBtn.addEventListener('click', function () {
    if (!lastPos) return;
    msg.hidden = false; msg.textContent = 'Saving…';
    post('/attendance/session/location', { lat: lastPos.coords.latitude, lng: lastPos.coords.longitude, acc: lastPos.coords.accuracy })
      .then(function (j) { msg.textContent = j.ok ? 'Saved as the office screen location. (A fixed location in Settings, if set, still takes priority.)' : (j.error || 'Could not save.'); lastCheck = 0; })
      .catch(function () { msg.textContent = 'Could not reach the server.'; });
  });
  window.addEventListener('pagehide', function () { if (watchId !== null) navigator.geolocation.clearWatch(watchId); });
  start();
})();
