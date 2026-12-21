const router = require('express').Router();
const { all, get, run } = require('../db');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const { flash } = require('../util');
const T = require('../time');

router.get('/notifications', (req, res) => {
  const rows = all('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100', req.user.id);
  const adminCounts = req.user.role === 'admin'
    ? { total: get('SELECT COUNT(*) c FROM notifications').c, read: get('SELECT COUNT(*) c FROM notifications WHERE is_read=1').c }
    : null;
  res.render('notifications', { title: 'Notifications', rows, adminCounts });
});

router.post('/notifications/read-all', (req, res) => {
  run('UPDATE notifications SET is_read=1 WHERE user_id=?', req.user.id);
  res.redirect('/notifications');
});

router.get('/notifications/:id/open', (req, res) => {
  run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', req.params.id, req.user.id);
  const n = all('SELECT link FROM notifications WHERE id=? AND user_id=?', req.params.id, req.user.id)[0];
  res.redirect(n && n.link && n.link.startsWith('/') ? n.link : '/notifications');
});

// ---- delete my own notification history
router.post('/notifications/clear', (req, res) => { // must come before /:id routes
  const scope = req.body.scope === 'read' ? 'read' : 'all';
  const r = scope === 'read'
    ? run('DELETE FROM notifications WHERE user_id=? AND is_read=1', req.user.id)
    : run('DELETE FROM notifications WHERE user_id=?', req.user.id);
  flash(req, 'ok', `${r.changes} notification${r.changes === 1 ? '' : 's'} deleted.`);
  res.redirect('/notifications');
});

router.post('/notifications/:id/delete', (req, res) => { // only your own
  run('DELETE FROM notifications WHERE id=? AND user_id=?', req.params.id, req.user.id);
  res.redirect('/notifications');
});

// ---- Administration: delete notification history for everyone
router.post('/notifications/admin-clear', requireRole('admin'), (req, res) => {
  const scope = String(req.body.scope || '');
  let r, label;
  if (scope === 'read') { r = run('DELETE FROM notifications WHERE is_read=1'); label = 'read'; }
  else if (scope === 'older') {
    const days = Math.max(1, Math.min(3650, parseInt(req.body.days, 10) || 30));
    r = run('DELETE FROM notifications WHERE created_at < ?', `${T.addDays(T.today(), -days)} 00:00:00`); label = `older than ${days} days`;
  } else if (scope === 'all') { r = run('DELETE FROM notifications'); label = 'all'; }
  else { flash(req, 'err', 'Choose what to delete.'); return res.redirect('/notifications'); }
  audit(req, 'notifications_clear', 'notifications', null, { scope, days: scope === 'older' ? req.body.days : null, count: r.changes });
  flash(req, 'ok', `Deleted ${label} notifications for everyone (${r.changes}).`);
  res.redirect('/notifications');
});

module.exports = router;
