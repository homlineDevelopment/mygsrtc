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

  // Mobile drawer: tap outside / pick a link closes it; swipe from the left edge opens, swipe left closes
  if (side) {
    document.addEventListener('click', function (e) {
      if (side.classList.contains('open') && !side.contains(e.target) && e.target !== btn && !(btn && btn.contains(e.target))) side.classList.remove('open');
    });
    side.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('nav a')) side.classList.remove('open'); });
    var sx = 0, sy = 0, tracking = false;
    document.addEventListener('touchstart', function (e) {
      var t = e.touches[0]; sx = t.clientX; sy = t.clientY;
      tracking = window.innerWidth <= 820 && (sx < 22 || side.classList.contains('open'));
    }, { passive: true });
    document.addEventListener('touchend', function (e) {
      if (!tracking) return; tracking = false;
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
      if (dy > 60 || Math.abs(dx) < 60) return;
      if (dx > 0 && !side.classList.contains('open') && sx < 22) side.classList.add('open');
      else if (dx < 0 && side.classList.contains('open')) side.classList.remove('open');
    }, { passive: true });
  }

  // Desktop: collapse / expand the sidebar with the arrow tab (remembered)
  var tab = document.getElementById('sideTab'), shell = document.querySelector('.shell');
  if (tab && shell) {
    var setCol = function (c) {
      shell.classList.toggle('collapsed', c);
      tab.setAttribute('aria-expanded', c ? 'false' : 'true');
      var t = c ? 'Show menu' : 'Hide menu';
      tab.setAttribute('aria-label', t); tab.title = t;
    };
    try { setCol(localStorage.getItem('sideCollapsed') === '1'); } catch (e) {}
    tab.addEventListener('click', function () {
      var c = !shell.classList.contains('collapsed');
      setCol(c);
      try { localStorage.setItem('sideCollapsed', c ? '1' : '0'); } catch (e) {}
    });
  }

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

  // Show / hide password: every password box gets an eye button.
  var EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a19.8 19.8 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 7 11 7a19.7 19.7 0 0 1-3.17 4.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  document.querySelectorAll('input[type="password"]').forEach(function (input) {
    var wrap = document.createElement('span');
    wrap.className = 'pw-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-eye';
    btn.setAttribute('aria-label', 'Show password');
    btn.setAttribute('title', 'Show password');
    btn.innerHTML = EYE;
    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF : EYE;
      var label = show ? 'Hide password' : 'Show password';
      btn.setAttribute('aria-label', label); btn.setAttribute('title', label);
      input.focus();
    });
    wrap.appendChild(btn);
    // never leave a password showing after the form is submitted or the page is restored from history
    window.addEventListener('pageshow', function () { input.type = 'password'; btn.innerHTML = EYE; });
  });

  // "Select all" checkbox:  <input type="checkbox" data-select-all="fieldName">
  document.querySelectorAll('[data-select-all]').forEach(function (all) {
    var name = all.getAttribute('data-select-all');
    all.addEventListener('change', function () {
      document.querySelectorAll('input[type="checkbox"][name="' + name + '"]').forEach(function (c) { c.checked = all.checked; });
    });
  });

  // Dismiss flash
  var al = document.querySelector('.alert.ok');
  if (al) setTimeout(function () { al.style.opacity = '.0'; }, 12000);
  window.__csrf = csrf;
})();
