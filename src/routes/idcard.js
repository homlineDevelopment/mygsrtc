const router = require('express').Router();
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const { get } = require('../db');
const { UPLOAD_DIR } = require('../util');
const T = require('../time');

// Permanent ID QR: identifies the employee only. It can never mark attendance (/a/:token needs a live server token).
const sign = (code) => crypto.createHmac('sha256', process.env.SESSION_SECRET || 'dev-only-secret-change-me').update(code).digest('hex').slice(0, 10);
const payload = (code) => `GSRTC-ID:${code}:${sign(code)}`;

function load(req, res) {
  const id = req.params.id ? Number(req.params.id) : req.user.employee_id;
  if (req.user.role !== 'admin' && id !== req.user.employee_id) { res.status(403).render('error', { title: 'Not allowed', message: 'You can only view your own ID card.' }); return null; }
  const e = get(
    `SELECT e.*, u.status, d.name department, g.name designation FROM employees e JOIN users u ON u.employee_id=e.id
       LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id WHERE e.id=?`, id);
  if (!e) { res.status(404).render('error', { title: 'Not found', message: 'Employee not found.' }); return null; }
  return e;
}

router.get('/idcard{/:id}', async (req, res) => {
  const e = load(req, res); if (!e) return;
  const qr = await QRCode.toDataURL(payload(e.emp_code), { width: 220, margin: 1 });
  res.render('idcard', { title: 'Digital ID card', e, qr });
});

router.get('/idcard-pdf{/:id}', async (req, res) => {
  const e = load(req, res); if (!e) return;
  const org = res.locals.org.org_name;
  const W = 243, H = 380; // ~ CR80 portrait in points (3.37in x 5.3in scaled)
  const doc = new PDFDocument({ size: [W, H], margin: 0 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${e.emp_code}-id-card.pdf"`);
  doc.pipe(res);
  doc.rect(0, 0, W, H).fill('#ffffff');
  doc.rect(0, 0, W, 74).fill('#17324D');
  doc.roundedRect(10, 17, 40, 40, 8).fill('#ffffff');
  try { doc.image(path.join(__dirname, '..', '..', 'public', 'img', 'logo-emblem.png'), 12, 19, { fit: [36, 36] }); } catch { /* logo file missing: leave the white tile */ }
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15).text(org, 58, 24, { width: W - 66 });
  doc.font('Helvetica').fontSize(7.5).fillColor('#cfe0f2').text('STAFF IDENTITY CARD', 58, 46);
  // photo
  // Photo: stored in the database (older local installs may still have it on disk)
  let photo = null;
  if (e.photo && /\.(jpe?g|png)$/i.test(e.photo)) {
    const row = get('SELECT data FROM stored_files WHERE name=?', e.photo);
    if (row) photo = Buffer.from(row.data);
    else { const f = path.join(UPLOAD_DIR, path.basename(e.photo)); if (fs.existsSync(f)) photo = fs.readFileSync(f); }
  }
  doc.roundedRect(W / 2 - 45, 88, 90, 108, 6).lineWidth(1.5).stroke('#17324D');
  if (photo) {
    try { doc.image(photo, W / 2 - 43, 90, { fit: [86, 104], align: 'center', valign: 'center' }); } catch { /* unsupported image: leave blank */ }
  } else {
    doc.fillColor('#c9d3de').font('Helvetica-Bold').fontSize(36).text((e.name || '?').trim()[0].toUpperCase(), W / 2 - 45, 122, { width: 90, align: 'center' });
  }
  doc.fillColor('#17324D').font('Helvetica-Bold').fontSize(13).text(e.name, 12, 206, { width: W - 24, align: 'center' });
  doc.font('Helvetica').fontSize(9).fillColor('#444').text(e.designation || '', 12, 224, { width: W - 24, align: 'center' });
  doc.fontSize(8.5).text(e.department || '', 12, 237, { width: W - 24, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#17324D').text(`ID: ${e.emp_code}`, 12, 254, { width: W - 24, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor('#444').text(`Joined: ${T.fmtDate(e.doj)}`, 12, 269, { width: W - 24, align: 'center' });
  const buf = await QRCode.toBuffer(payload(e.emp_code), { width: 200, margin: 1 });
  doc.image(buf, W / 2 - 40, 284, { width: 80 });
  doc.rect(0, H - 14, W, 14).fill(e.status === 'active' ? '#1b7f4b' : '#b3261e');
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(7).text(e.status === 'active' ? 'ACTIVE' : String(e.status).toUpperCase(), 0, H - 10, { width: W, align: 'center' });
  doc.end();
});

module.exports = router;
