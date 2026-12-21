// Optional: creates demo accounts for testing. Run:  npm run seed:demo
require('dotenv').config();
const { get, createEmployeeWithUser, run } = require('../src/db');

function seed() {
  const PASSWORD = 'Demo@12345';
  const people = [
    { name: 'Dr. Director', email: 'director@mygsrtc.local', role: 'director', designation: 'Director', department: 'Administration' },
    { name: 'Asha Assistant', email: 'ad@mygsrtc.local', role: 'asst_director', designation: 'Assistant Director', department: 'Administration' },
    { name: 'Ravi Accountant', email: 'ravi@mygsrtc.local', role: 'staff', designation: 'Accountant', department: 'Accounts' },
    { name: 'Meena Coordinator', email: 'meena@mygsrtc.local', role: 'staff', designation: 'Coordinator', department: 'Operations' },
    { name: 'Kiran Clerk', email: 'kiran@mygsrtc.local', role: 'staff', designation: 'Clerk', department: 'Operations' },
  ];
  for (const p of people) {
    if (get('SELECT 1 FROM employees WHERE email=?', p.email)) { console.log('exists:', p.email); continue; }
    createEmployeeWithUser({ ...p, password: PASSWORD, mustChange: 0 });
    console.log('created:', p.email, `(${p.role})`);
  }
  if (!get("SELECT 1 FROM calendar_events WHERE type='holiday'")) {
    const T = require('../src/time');
    const y = T.thisYear();
    for (const [d, t] of [[`${y}-01-26`, 'Republic Day'], [`${y}-08-15`, 'Independence Day'], [`${y}-10-02`, 'Gandhi Jayanti'], [`${y}-12-25`, 'Christmas']]) {
      run("INSERT INTO calendar_events(title,type,start_date,created_at) VALUES(?,'holiday',?,?)", t, d, T.stamp());
    }
    console.log('added sample holidays');
  }
  console.log(`\nDemo password for all demo accounts: ${PASSWORD}`);
}

module.exports = { seed, PASSWORD: 'Demo@12345' };
if (require.main === module) seed();
