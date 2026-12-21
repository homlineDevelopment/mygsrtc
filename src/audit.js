const { run } = require('./db');
const T = require('./time');

function audit(req, action, entity, entityId, details) {
  const uid = req && req.session ? req.session.userId || null : null;
  const ip = req && req.ip ? req.ip : null;
  run('INSERT INTO audit_logs(user_id,action,entity,entity_id,details,ip,created_at) VALUES(?,?,?,?,?,?,?)',
    uid, action, entity || null, entityId || null,
    typeof details === 'string' ? details : JSON.stringify(details || {}), ip, T.stamp());
}

module.exports = { audit };
