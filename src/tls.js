// Self-signed HTTPS certificate for the office LAN. Browsers only allow live camera access on HTTPS pages.
// Phones show a one-time "not private" warning because the certificate is not from a public authority.
const fs = require('fs');
const path = require('path');
const selfsigned = require('selfsigned');
const qr = require('./qr');

const dir = path.join(__dirname, '..', 'data', 'tls');

async function load() {
  fs.mkdirSync(dir, { recursive: true });
  const ips = qr.lanAddresses().sort();
  const extra = String(process.env.PUBLIC_BASE_URL || '').match(/\/\/([^:/]+)/);
  const hosts = ['localhost', ...(extra && !/^\d+\.\d+\.\d+\.\d+$/.test(extra[1]) ? [extra[1]] : [])];
  const want = JSON.stringify({ ips, hosts });
  const f = { key: path.join(dir, 'key.pem'), cert: path.join(dir, 'cert.pem'), meta: path.join(dir, 'meta.json') };
  const fresh = fs.existsSync(f.key) && fs.existsSync(f.cert) && fs.existsSync(f.meta) && fs.readFileSync(f.meta, 'utf8') === want;
  if (!fresh) { // (re)issue when missing or when this PC's addresses changed
    const altNames = [...hosts.map((value) => ({ type: 2, value })), ...ips.map((ip) => ({ type: 7, ip })), { type: 7, ip: '127.0.0.1' }];
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'My GSRTC HRMS' }], {
      days: 825, keySize: 2048, algorithm: 'sha256', extensions: [{ name: 'subjectAltName', altNames }],
    });
    fs.writeFileSync(f.key, pems.private);
    fs.writeFileSync(f.cert, pems.cert);
    fs.writeFileSync(f.meta, want);
  }
  return { key: fs.readFileSync(f.key), cert: fs.readFileSync(f.cert) };
}

module.exports = { load };
