// Private file access: nothing is public. Each file is released only to people who may see it.
const router = require('express').Router();
const path = require('path');
const fs = require('fs');
const { get } = require('../db');
const { UPLOAD_DIR, MIME } = require('../util');

router.get('/files/:name', (req, res) => {
  const name = path.basename(req.params.name);
  const u = req.user;
  let ok = false;
  if (get('SELECT 1 FROM employees WHERE photo=?', name)) ok = true; // photos: any signed-in user (directory / ID cards)
  const leave = get('SELECT employee_id FROM leave_applications WHERE attachment=?', name);
  if (leave) ok = u.role !== 'staff' ? true : leave.employee_id === u.employee_id;
  const doc = get('SELECT employee_id FROM employee_documents WHERE file=?', name);
  if (doc) ok = u.role === 'admin' || doc.employee_id === u.employee_id;
  if (!ok) return res.status(403).render('error', { title: 'Not allowed', message: 'You do not have access to this file.' });

  const row = get('SELECT mime,data FROM stored_files WHERE name=?', name);
  if (row) {
    res.set('Content-Type', row.mime || MIME[path.extname(name)] || 'application/octet-stream');
    res.set('Cache-Control', 'private, max-age=3600');
    return res.send(Buffer.from(row.data));
  }
  // Files saved by older versions of the app live on disk (local installs only).
  const legacy = path.join(UPLOAD_DIR, name);
  if (fs.existsSync(legacy)) return res.sendFile(legacy);
  res.status(404).render('error', { title: 'Not found', message: 'That file is no longer available.' });
});

module.exports = router;
