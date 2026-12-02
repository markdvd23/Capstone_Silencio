# Deploying Silencio to the cloud

How to run Silencio without localhost: backend and PostgreSQL on **Railway**, the
dashboard on **Vercel**, and the zone coordinator posting to them over HTTPS. The
table units and the coordinator stay in the library; only the server side moves.

```
Table units ──ESP-NOW──▶ Zone coordinator ──HTTPS (internet)──▶ Railway: backend ⇄ Postgres
                                                                    ▲
                                    Vercel: dashboard (any browser) ┘
```

The local setup keeps working the whole time. Section 7 explains how to fall back
to it, for example if the library's internet drops on defense day.

Code for this lives on the `cloud-deploy` branch (backend `8920d7f`, dashboard
`2d019c1`, coordinator `0dce632`) until it is merged to `master`.

---

## 0. Before you start

| You need | Notes |
|---|---|
| A Railway account linked to GitHub | Railway only sees repos from a linked GitHub account that can open `markdvd23/Capstone_Silencio`. Railway needs a payment method; expect a few US dollars a month for this load. |
| A Vercel account linked to GitHub | The free plan is enough. |
| The `cloud-deploy` branch pushed to GitHub | `git push -u origin cloud-deploy` |
| PostgreSQL 18 tools on the laptop | Already installed: `C:\Program Files\PostgreSQL\18\bin\` (`pg_dump`, `psql`) |
| Your local `silencio-backend/.env` | You copy values from it into Railway by hand. Never paste them into chat, docs or commits. |
| About 1–2 hours | Most of it is waiting for builds. |

**Rule for this whole guide:** secret values are typed only into Railway's and
Vercel's *Variables* screens. They never go into a file in the repo.

---

## 1. Railway: create the project and the database

1. Railway → **New Project** → **Deploy PostgreSQL**. This creates a service
   named *Postgres*.
2. Open the Postgres service → **Database** / **Data** tab, or connect and run
   `SELECT version();`. **Use PostgreSQL 17 or newer** (18 matches your laptop).
   Your dumps come from 18.4; older servers reject parts of them.
3. Open Postgres → **Variables**. Note two of them (you only *use* them, never
   copy them into files):
   - `DATABASE_URL`: the private address, used by the backend inside Railway.
   - `DATABASE_PUBLIC_URL`: the public address, used once from the laptop to
     load your data.

Do **not** add the backend service yet. The database has to be loaded first:
the backend creates some tables at boot, and a half-created database makes the
restore in step 2 fail with "already exists" errors.

---

## 2. Load your data into the cloud database

Make a **fresh** dump on the day you deploy. Don't use the September files in
`silencio-backend/backup/`: a fresh dump carries your current calibration,
settings, users and readings.

In PowerShell, from `silencio-backend/`:

```powershell
$pg = "C:\Program Files\PostgreSQL\18\bin"

# 1. Dump the local database (asks for your local Postgres password).
#    --no-owner / --no-privileges: Railway's user is not your local one.
& "$pg\pg_dump.exe" -h localhost -U postgres -d silencio --no-owner --no-privileges -f backup\silencio-cloud.sql

# 2. Load it into Railway. Paste DATABASE_PUBLIC_URL from Railway when asked;
#    Read-Host keeps it out of your shell history and out of any file.
$cloud = Read-Host "Paste Railway DATABASE_PUBLIC_URL"
& "$pg\psql.exe" $cloud -v ON_ERROR_STOP=1 -f backup\silencio-cloud.sql
Remove-Variable cloud
```

If your local database or user has a different name, take them from
`DATABASE_URL` in your `.env` (the part after the last `/` is the database name).

These exact commands were rehearsed on 2 Dec 2026 against a scratch database:
9.2 MB dump, restored with no errors, all counts equal.

**If Railway's Postgres is 16 or older**, the restore stops at line 13,
`SET transaction_timeout = 0;` (a PostgreSQL 17 setting). Delete that one line
from `silencio-cloud.sql` and run the restore again. Nothing else in the dump
depends on the version.

Check it arrived:

```powershell
$cloud = Read-Host "Paste Railway DATABASE_PUBLIC_URL"
& "$pg\psql.exe" $cloud -c "SELECT COUNT(*) FROM users;" -c "SELECT COUNT(*) FROM noise_readings;" -c "SELECT COUNT(*) FROM noise_sensor_calibrations;"
Remove-Variable cloud
```

The counts should match the laptop's. `node check-setup.mjs` prints the local
ones.

`backup\silencio-cloud.sql` contains personal data (user accounts). It is
gitignored. Delete it once the cloud copy is confirmed, or keep it only on the
laptop.

---

## 3. Railway: deploy the backend

1. In the same project → **New** → **GitHub Repo** → `markdvd23/Capstone_Silencio`.
2. Open the new service → **Settings**:
   - **Source → Branch:** `cloud-deploy` (switch to `master` after merging).
   - **Root Directory:** `silencio-backend`
   - **Start command:** leave empty. Railway runs `npm start`, which is
     `node server.js`.
   - **Healthcheck path:** `/api/health`
3. **Settings → Networking → Generate Domain.** You get something like
   `https://<name>.up.railway.app`. This is the **backend URL**; write it down.
4. **Variables.** Add these. Type each value yourself; most are copied from
   your local `.env`:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Railway's reference to the Postgres service, `${{Postgres.DATABASE_URL}}` (private network, no SSL needed) |
| `JWT_SECRET` | A **new** long random value: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Everyone signs in again once. |
| `INGEST_API_KEY` | **The same value as your local `.env`.** It must equal the key compiled into the coordinator's `secrets.h`, or every batch gets 401. |
| `FRONTEND_URL` | The Vercel dashboard URL (fill in after step 4, then redeploy) |
| `CORS_ORIGINS` | The same Vercel dashboard URL, no trailing slash |
| `PUBLIC_API_URL` | The backend URL from step 3 |
| `TZ` | `Asia/Manila` |
| `LED_LIVE_SECONDS` | `10` (same as local) |
| `OFFLINE_THRESHOLD_SECONDS` | `60` |
| `EPISODE_GAP_SECONDS` | `300` |
| `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_SMTP_SECURE`, `EMAIL_SMTP_USER`, `EMAIL_SMTP_PASS`, `EMAIL_FROM` | Same as local, if email is set up. Leave them out to keep email off. |

   Not needed on Railway: `PORT` (Railway sets it), `MDNS_HOSTNAME` (mDNS
   turns itself off on Railway), `TRUST_PROXY` (on automatically on Railway),
   `DB_TIMEZONE` (defaults to `Asia/Manila`).

5. Deploy, then open **Deployments → View logs**. A healthy start shows:
   - `Silencio backend running on port ...`
   - `CORS: dashboard origins allowed: https://...`
   - `mDNS: off (cloud or MDNS_HOSTNAME=off)`
   - `Device ingest is key-protected (INGEST_API_KEY set).`
6. Check from the laptop:

```powershell
curl.exe -s https://<name>.up.railway.app/api/health
```

   Expected: `{"ok":true,"dbTime":"..."}`.

---

## 4. Vercel: deploy the dashboard

1. Vercel → **Add New → Project** → import `markdvd23/Capstone_Silencio`.
2. **Root Directory:** `silencio-dashboard`. Vercel detects Vite;
   `vercel.json` already sets the build command, the output folder, and the
   rewrite that stops refreshes from returning 404.
3. **Environment Variables:** `VITE_API_BASE` = the backend URL from step 3,
   with no trailing slash. If you forget it, the build stops with a message
   saying so. That is deliberate.
4. **Branch:** deploy `cloud-deploy`. In Vercel, the production branch is set
   under Settings → Git; or open the branch's preview deployment.
5. Deploy. You get `https://<project>.vercel.app`. This is the **dashboard URL**.
6. Back in **Railway → backend → Variables**, set `FRONTEND_URL` and
   `CORS_ORIGINS` to the dashboard URL and let it redeploy.
7. Open the dashboard URL on your phone (mobile data, not the laptop) and sign
   in. If the login says "Failed to fetch", check `VITE_API_BASE` (step 3 of
   this section) and `CORS_ORIGINS` (step 6).

---

## 5. Check the coordinator will trust the backend's certificate

Before flashing, on the laptop:

```bash
cd silencio-firmware/zone-coordinator
node tools/check_root_cas.mjs <name>.up.railway.app
```

- `TRUSTED`: go on to step 6.
- `REJECTED`: the host uses a certificate authority that isn't built in. Add
  its root's name to `WANTED` in `tools/gen_root_cas.mjs`, run
  `node tools/gen_root_cas.mjs`, rebuild, and check again.

---

## 6. Flash and point the zone coordinator

This is the **only** hardware step. Connect the **ESP32 coordinator** with a USB
**DATA** cable; a charge-only cable shows no COM port. The table units are not
reflashed.

1. Check `silencio-firmware/zone-coordinator/src/secrets.h`: `INGEST_API_KEY`
   equals Railway's `INGEST_API_KEY`, and the Wi-Fi list includes the network
   the library will use. That network needs **internet access with no login
   page**: the `silencio` hotspot with mobile data, or a 2.4 GHz pocket Wi-Fi.
   Campus Wi-Fi with a sign-in page will not work.
2. Flash and open the monitor:

```bash
cd silencio-firmware/zone-coordinator
pio run -t upload --upload-port COMx
pio device monitor -b 115200
```

3. In the monitor, type (one line, your backend URL):

```
host https://<name>.up.railway.app
```

4. Watch for:
   - `CLOUD mode: posting to https://...`
   - while the clock sets, possibly `waiting for the clock (NTP) before HTTPS - readings held` for a few seconds
   - then `forwarded N table(s) -> 200` and `led ND-B1-01 -> green`
5. Type `host` to confirm: mode `CLOUD`, certificate `checked against
   built-in roots`, clock `set`.

The setting survives reboots and power cuts. Flashing keeps saved Wi-Fi
networks and the `host` setting.

| The monitor says | Meaning | Fix |
|---|---|---|
| `forward failed (401)` + `INGEST_API_KEY here differs` | Key mismatch | Make Railway's `INGEST_API_KEY` equal `secrets.h`, or rebuild with the right key |
| `forward failed (-1)` + `TLS: ... verify failed` | Certificate not trusted | Step 5 |
| `forward failed (-1)`, no TLS line | No internet, or wrong address | Check the Wi-Fi has internet; check the URL with `host`; test `/api/health` from a phone |
| `waiting for the clock` for more than a minute | NTP blocked on this network | Try another network (hotspot) |
| `forward failed (404)` | URL wrong | Use only the base URL: `host https://<name>.up.railway.app` |
| `forward failed (5xx)` | Backend error | Railway → Deployments → logs |

**Emergency only:** if the certificate check fails right before a demo and
there's no time to rebuild, `tls insecure` turns the check off. It is announced
at every boot until you type `tls verify`. Turn it back on afterwards.

---

## 7. Going back to local mode (fallback)

If the internet or the cloud fails:

1. On the laptop: double-click `Start-Demo.bat` (backend, dashboard, device
   check, as before).
2. On the coordinator's serial monitor: `host auto` (or `host <laptop-ip>`).
   It returns to mDNS / local discovery straight away.
3. Use the local dashboard at `http://localhost:5173`.

Readings stored while in cloud mode stay in the cloud database, and readings
taken in local mode stay on the laptop. To return to the cloud later:
`host https://<name>.up.railway.app`.

---

## 8. Library test checklist

Run this at least once in the library before the defense, on the network you
will use on the day.

- [ ] `https://<name>.up.railway.app/api/health` returns `ok: true` from a phone on mobile data
- [ ] Dashboard opens on a phone, sign-in works, refreshing `/alerts` does not 404
- [ ] Coordinator monitor shows `forwarded N table(s) -> 200` every ~2 s
- [ ] Devices page shows both tables online with the expected calibration
- [ ] Quiet table shows green
- [ ] Talking at a table: yellow at once, then red, and an alert appears on the phone's dashboard
- [ ] Red returns to green about 10 s after talking stops
- [ ] Reports / Analytics show times in Philippine time, not 8 hours off
- [ ] Turn the hotspot's mobile data off for a minute: yellow still works, forwards fail, and they recover when data returns
- [ ] Fallback rehearsed once: `host auto` + `Start-Demo.bat` works

---

## 9. After deploying

- Update the manuscript **in Google Drive**: the system architecture (hosted
  backend, database and dashboard; HTTPS uplink) and where readings are
  stored. Audio is still never recorded.
- Merge `cloud-deploy` into `master`, then switch Railway and Vercel to
  deploy `master`.
- Record the backend and dashboard URLs in `docs/HANDOFF.md`. The URLs are
  not secret; the variable values are.
- Root certificates in `src/root_cas.h` are valid until 2035–2040. Re-run
  step 5 if the host ever changes.
