const router = require('express').Router();
const { all, run } = require('../db');

router.get('/notifications', (req, res) => {
  const rows = all('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100', req.user.id);
  res.render('notifications', { title: 'Notifications', rows });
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

module.exports = router;
