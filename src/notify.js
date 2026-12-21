const { run, all, get } = require('./db');
const T = require('./time');

function notify(userId, title, body, link) {
  if (!userId) return;
  run('INSERT INTO notifications(user_id,title,body,link,created_at) VALUES(?,?,?,?,?)', userId, title, body || '', link || null, T.stamp());
}
function notifyRole(role, title, body, link) {
  for (const u of all("SELECT id FROM users WHERE role=? AND status='active'", role)) notify(u.id, title, body, link);
}
function notifyAll(title, body, link, departmentId) {
  const rows = departmentId
    ? all("SELECT u.id FROM users u JOIN employees e ON e.id=u.employee_id WHERE u.status='active' AND e.department_id=?", departmentId)
    : all("SELECT id FROM users WHERE status='active'");
  for (const u of rows) notify(u.id, title, body, link);
}
function unreadCount(userId) {
  return get('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0', userId).c;
}

module.exports = { notify, notifyRole, notifyAll, unreadCount };
