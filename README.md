# My GSRTC – Staff Management & HRMS Portal

Staff records, QR attendance, leave with approvals, organisation calendar, announcements, ID cards,
Excel/PDF reports and an audit log – built from `Staff_Management_HRMS_Portal_Report.pdf` (Phase 1 + 2).

## Run it

```
npm install
copy .env.example .env      # then edit .env (SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD)
npm start
```

The console prints two addresses: `localhost` for this PC, and a **LAN address** (e.g. `http://192.168.1.20:3000`)
for phones on the same Wi-Fi. Requires Node 22.13+.

First sign-in: the Administrator from `.env` (default `admin@mygsrtc.local` / `Admin@12345`).
You are forced to change the password immediately.

Optional test accounts: `npm run seed:demo` (director, assistant director and 3 staff, password `Demo@12345`).
Do **not** use these on a real deployment.

## Daily attendance

1. Admin → **Attendance QR** → *Start check-in* (or check-out). Put that page on an office screen.
2. Staff scan the QR with their normal **phone camera**, sign in if asked, and the check-in is recorded.
3. The QR changes every 45 s (30–60 s, configurable). Old screenshots, expired codes, repeat scans and the
   permanent ID-card QR are all rejected by the server.

Staff can also open **Mark attendance** in the portal (menu or dashboard button) for a **live camera scanner**.
Browsers only allow live camera access on HTTPS pages, so the portal also serves a secure address
(`https://<office-ip>:3443`, printed at start-up, certificate created automatically in `data/tls`).
Each phone shows a one-time certificate warning (Advanced → Proceed); after that the scanner works.
If the camera can't be used there is a "take a photo of the QR" fallback. The server validates every scan.
Open port 3443 in Windows Firewall as well as 3000. Set `HTTPS_PORT=0` in `.env` to turn HTTPS off.

Set `PUBLIC_BASE_URL` in `.env` if the auto-detected LAN address is wrong.
**Same-location check** (Settings → on by default): the Administrator's QR screen shares its location, and a scan only counts if the
phone is within the allowed distance (default 150 m). Staff phones are asked to share their location when they scan; the position at that moment (and the distance) is saved with the
attendance record and shown to Administration on the dashboard (map and table). Positions are only collected at scan time, never tracked continuously. This needs HTTPS (the portal's secure address, or the Vercel URL). The QR screen should be
a phone/tablet or a PC with good location accuracy. It is a strong deterrent, not a guarantee: phones with spoofed GPS can fool any
browser-based check, and the rotating QR still has to be scanned from the screen. Administration can record approved off-site duty manually.

**Choosing the office on a map:** *Settings → Choose the office location on the map* lets Administration search an address, click the
map or drag the pin, and see the allowed-distance ring, then **Save settings**. The map uses OpenStreetMap tiles and OpenStreetMap's
address search, so the Administrator's browser contacts those services (light, occasional use is within their policy; for heavy use
switch to a paid tile provider). Leaflet (BSD licence) is bundled in `public/vendor/leaflet`.

Optional: *Settings → Office network check* limits marking to the office Wi-Fi (prefixes such as `192.168.1.`).

## Connect the Google Sheet

The portal database is the main record; each check-in/out is also pushed to your sheet
(`Attendance` tab, one row per employee per day, check-out updates the same row).
If Google can't be reached, records wait in a queue and are retried every 2 minutes.

1. Open the sheet → **Extensions → Apps Script**.
2. Paste all of `google-apps-script/Code.gs`, change `SECRET` to a long random text, save.
3. **Deploy → New deployment → Web app** · Execute as **Me** · Access **Anyone** → Deploy → authorise → copy the URL.
4. Portal → **Settings → Google Sheet**: paste the URL and the same secret → Save → **Test connection**.
5. Existing records can be sent with *Attendance → Resend month*.

"Anyone" access only means the URL is reachable; every request must carry your secret or it is refused.
Keep the URL and secret private.

## Deploy to Vercel (cloud)

The same code runs on Vercel with a hosted Postgres instead of the local database file:

1. Push this repo to GitHub and import it in Vercel (framework: *Other*, no build command).
2. In the Vercel project: **Storage → Create → Neon (Postgres)** and connect it to the project. This adds `DATABASE_URL` for you.
3. Add these Environment Variables (copy `.env.example`): `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `TZ_NAME`,
   `SHEETS_WEBHOOK_URL`, `SHEETS_SECRET`.
4. Deploy. On first start the app creates its tables and the Administrator account.

Notes: uploads (photos, documents, leave attachments) are stored inside the database and are limited to 4 MB
(Vercel's request limit). Attendance is still copied to your Google Sheet by the Apps Script. If Google can't be
reached the record waits in the queue and is sent with the next scan, or use *Attendance → Resend month*.
Run `npm test` to check the whole app against an in-memory Postgres.

## Roles (set per person; Designation is just a job title)

| | Administration | Director | Asst. Director | Staff |
|---|---|---|---|---|
| Staff records | full | view | view | own profile |
| Attendance | all, manual correction | all | all | own |
| Leave approval | override / manage | yes | yes | – |
| Calendar | manage | view | view | view |
| Settings, permissions, audit | full | – | – | – |

Export / report rights for Director, Assistant Director and Staff are switchable in *Settings → Permissions*.
Leave workflow is switchable in *Settings*: Assistant Director → Director (default) or either one.

## Data & security notes

- Database: `data/hrms.db` (SQLite). **Back this folder and `uploads/` up regularly.**
- Passwords are bcrypt-hashed; forms are CSRF-protected; sessions are server-side; failed logins are throttled.
- Uploaded files are private and only served to people allowed to see them.
- The server speaks plain HTTP. For access outside the office, put it behind an HTTPS reverse proxy and set `TRUST_PROXY=1`.
- All times use `TZ_NAME` (default `Asia/Kolkata`).
- No email is sent; notifications are in-portal and Administration resets passwords. Email can be added later.

## Before real use

Confirm in *Settings*: office timings, grace period, working days, leave types and entitlements,
holidays (Calendar), departments and designations.
