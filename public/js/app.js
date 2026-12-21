// Small progressive enhancements (CSP forbids inline handlers, so everything is wired here).
(function () {
  var csrf = document.body.getAttribute('data-csrf');

  // Multipart (file upload) forms are parsed after the CSRF check, so send the token in the URL too.
  document.querySelectorAll('form[enctype="multipart/form-data"]').forEach(function (f) {
    var a = f.getAttribute('action') || window.location.pathname;
    if (csrf && a.indexOf('_csrf=') < 0) f.setAttribute('action', a + (a.indexOf('?') < 0 ? '?' : '&') + '_csrf=' + encodeURIComponent(csrf));
  });

  // Mobile menu
  var btn = document.getElementById('menuBtn'), side = document.getElementById('side');
  if (btn && side) btn.addEventListener('click', function () { side.classList.toggle('open'); });

  // Confirm before risky actions:  <form data-confirm="Are you sure?">
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute && e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // Auto-submit filters:  <select data-autosubmit>
  document.querySelectorAll('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () { el.form.submit(); });
  });

  // Show/hide blocks by checkbox or select:  data-toggle="#id"
  document.querySelectorAll('[data-toggle]').forEach(function (el) {
    var t = document.querySelector(el.getAttribute('data-toggle'));
    if (!t) return;
    var sync = function () { t.hidden = !el.checked; };
    el.addEventListener('change', sync); sync();
  });

  // Leave form: live day count
  var lf = document.getElementById('leaveForm');
  if (lf) {
    var out = document.getElementById('dayCount');
    var from = lf.elements.from_date, to = lf.elements.to_date, half = lf.elements.half_day;
    var update = function () {
      if (!from.value || !to.value) { out.textContent = '–'; return; }
      if (half && from.value !== to.value) half.value = '';
      var q = new URLSearchParams({ from: from.value, to: to.value, half: half ? half.value : '' });
      fetch('/leave/preview?' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); })
        .then(function (j) { out.textContent = j.days ? j.days + ' day(s)' : 'No working days selected'; });
    };
    [from, to, half].forEach(function (el) { if (el) el.addEventListener('change', update); });
    if (to && from) from.addEventListener('change', function () { if (!to.value || to.value < from.value) to.value = from.value; update(); });
    update();
  }

  // Dismiss flash
  var al = document.querySelector('.alert.ok');
  if (al) setTimeout(function () { al.style.opacity = '.0'; }, 12000);
  window.__csrf = csrf;
})();
