// Private file access: nothing in /uploads is public. Each file is released only to people who may see it.
const router = require('express').Router();
const path = require('path');
const { get } = require('../db');
const { UPLOAD_DIR } = require('../util');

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
  res.sendFile(path.join(UPLOAD_DIR, name), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

module.exports = router;
