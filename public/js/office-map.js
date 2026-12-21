// Map picker for the fixed office location (Settings). Fills the latitude / longitude boxes; "Save settings" stores them.
(function () {
  var el = document.getElementById('officeMap');
  var form = document.getElementById('general');
  if (!el || !form || !window.L) return;
  var latIn = form.elements.office_lat, lngIn = form.elements.office_lng, radIn = form.elements.location_radius_m;
  var hint = document.getElementById('omHint');
  var results = document.getElementById('omResults');
  var num = function (v) { var n = parseFloat(v); return isFinite(n) ? n : null; };
  var radius = function () { return num(radIn.value) || 150; };

  var lat0 = num(latIn.value), lng0 = num(lngIn.value);
  var has = lat0 !== null && lng0 !== null;
  var map = L.map(el).setView(has ? [lat0, lng0] : [22.5, 79], has ? 17 : 5); // whole of India until a point is chosen
  L.Icon.Default.imagePath = '/static/vendor/leaflet/images/';
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(map);
  var marker = null, circle = null;

  function put(la, ln, fly) {
    if (!marker) {
      marker = L.marker([la, ln], { draggable: true }).addTo(map);
      marker.on('dragend', function () { var p = marker.getLatLng(); set(p.lat, p.lng); });
      circle = L.circle([la, ln], { radius: radius(), color: '#1b7f4b', weight: 2, dashArray: '5 4', fillOpacity: 0.08 }).addTo(map);
    } else { marker.setLatLng([la, ln]); circle.setLatLng([la, ln]); }
    if (fly) map.setView([la, ln], Math.max(map.getZoom(), 17));
  }
  function set(la, ln, fly) {
    latIn.value = la.toFixed(6); lngIn.value = ln.toFixed(6);
    put(la, ln, fly);
    hint.innerHTML = 'Selected <b>' + la.toFixed(6) + ', ' + ln.toFixed(6) + '</b>. Click <b>Save settings</b> to keep it.';
  }
  function clearPin() {
    if (marker) { map.removeLayer(marker); map.removeLayer(circle); marker = circle = null; }
    latIn.value = ''; lngIn.value = '';
    hint.textContent = 'Cleared. Click Save settings to go back to using the QR screen\'s own location.';
  }

  if (has) put(lat0, lng0, false);
  map.on('click', function (e) { set(e.latlng.lat, e.latlng.lng); });
  var typed = function () { var a = num(latIn.value), b = num(lngIn.value); if (a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180) put(a, b, true); };
  latIn.addEventListener('change', typed); lngIn.addEventListener('change', typed);
  radIn.addEventListener('input', function () { if (circle) circle.setRadius(radius()); });
  document.getElementById('omClear').addEventListener('click', clearPin);

  // this device's position
  document.getElementById('omHere').addEventListener('click', function () {
    if (!navigator.geolocation || !window.isSecureContext) { hint.textContent = 'Your browser only shares location on a secure (HTTPS) page.'; return; }
    hint.textContent = 'Finding this device… allow location if asked.';
    navigator.geolocation.getCurrentPosition(function (p) { set(p.coords.latitude, p.coords.longitude, true); },
      function () { hint.textContent = 'Could not get this device\'s location. Search for the address or click the map instead.'; },
      { enableHighAccuracy: true, timeout: 25000 });
  });

  // address search (OpenStreetMap Nominatim)
  var q = document.getElementById('omSearch');
  function find() {
    var text = q.value.trim(); if (!text) return;
    results.hidden = false; results.textContent = 'Searching…';
    fetch('https://nominatim.openstreetmap.org/search?format=json&limit=5&q=' + encodeURIComponent(text))
      .then(function (r) { return r.json(); })
      .then(function (list) {
        results.textContent = '';
        if (!list.length) { results.textContent = 'Nothing found. Try a more general name, or click the map.'; return; }
        list.forEach(function (it) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'omres'; b.textContent = it.display_name;
          b.addEventListener('click', function () { results.hidden = true; set(parseFloat(it.lat), parseFloat(it.lon), true); });
          results.appendChild(b);
        });
      })
      .catch(function () { results.textContent = 'Search is not available right now. Click the map instead.'; });
  }
  document.getElementById('omFind').addEventListener('click', find);
  q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); find(); } });

  setTimeout(function () { map.invalidateSize(); }, 200);
  if (location.hash === '#office') setTimeout(function () { el.scrollIntoView({ block: 'center' }); }, 300);
})();
