# Setting up Silencio on another laptop

Read this before copying anything. Three of the files this project needs are
deliberately excluded from version control, so a plain copy or `git clone`
produces a setup that looks complete and then fails in ways that do not point at
the cause.

There is a script that checks for exactly those problems:

```
cd silencio-backend
node check-setup.mjs
```

Run it first on the new machine. It reports what is missing and how to fix each
item. Everything below is the work it will ask for.

---

## 1. What to copy

Copy the whole `Capstone_Silencio` folder, **or** clone the repository and then
hand-copy the files below, which are gitignored and will not come with it:

| File | Holds | Without it |
|---|---|---|
| `silencio-backend/.env` | database URL, JWT secret, device API key, SMTP | backend will not start |
| `silencio-firmware/table-unit/src/secrets.h` | Wi-Fi, API key, node identity | cannot build node firmware |
| `silencio-firmware/zone-coordinator/src/secrets.h` | Wi-Fi, API key, coordinator id | cannot build coordinator firmware |

You can skip `node_modules` and `.pio` — both are rebuilt by the install steps.
They are large and copying them across machines causes more problems than it
saves.

## 2. Install the prerequisites

- **Node.js 18 or newer** — nodejs.org. This project is developed on 24.
- **PostgreSQL 18** — postgresql.org. Remember the password you set for the
  `postgres` user; it goes in `DATABASE_URL`.
- **VS Code + the PlatformIO extension** — only if you will flash firmware from
  this machine. Not needed just to run the system.

## 3. Restore the database

The database is the part that cannot be recreated from the code. `schema.sql`
builds empty tables; it does not bring your readings, training samples,
calibrations, or user accounts.

A dump lives in `silencio-backend/backup/`. On the new machine:

```
createdb -U postgres silencio
psql -U postgres -d silencio -f silencio-backend/backup/silencio-YYYYMMDD.sql
```

If `psql` is not on PATH (it usually is not on Windows), use the full path:

```
"C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -d silencio -f ...
```

To make a fresh dump from the original machine before moving:

```
"C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" -U postgres -d silencio ^
  --no-owner --no-privileges -f backup\silencio-new.sql
```

**Starting empty instead:** run `silencio-backend/schema.sql`. You get working
software with no history — no calibration, no training samples, and the
classifier evaluation will have nothing to measure.

## 4. Point `.env` at this machine

`DATABASE_URL` contains the PostgreSQL password, which will differ on the new
laptop. Edit it to match:

```
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/silencio
```

Leave `INGEST_API_KEY` **exactly as it is**. It must match the value compiled
into both `secrets.h` files, or every device gets a 401 and the dashboard sits
empty with no visible error. `check-setup.mjs` compares them for you.

## 5. Install and run

```
cd silencio-backend   && npm install && node server.js
cd silencio-dashboard && npm install && npm run dev
```

Backend on port 4000, dashboard on 5173.

## 6. Open the firewall

Windows blocks inbound connections by default, so the ESP boards cannot reach
the backend even though everything is running. Once, in an **administrator**
terminal:

```
netsh advfirewall firewall add rule name="Silencio 4000" dir=in action=allow protocol=TCP localport=4000
```

Symptom if you skip it: the dashboard works on the laptop itself, and every
device reports `forward failed (-1)`.

## 7. Tell the devices where the server is

The new laptop has a different IP. The coordinator is the only device that needs
to know it — the table nodes learn it from the coordinator's heartbeat.

Find the address (`check-setup.mjs` prints it), then over the coordinator's
serial monitor at 115200:

```
host 192.168.1.42     ← the new laptop's address; survives reboot
host                  ← shows what it is using now
host auto             ← clears it and goes back to discovery
```

**Set a DHCP reservation for the laptop on your router.** During development
this address changed five times in one day, and every change silently broke
every device. Binding the laptop's MAC to a fixed IP in the router admin page
takes two minutes and removes the whole problem.

## 8. Verify

```
cd silencio-backend
node check-setup.mjs
```

All green means the software is ready. For the hardware, watch the coordinator's
serial output — you want:

```
forwarded 1 table(s) -> 200
  led ND-B1-01 -> normal
```

`-> 200` means the server accepted it. Anything else is the firewall (step 6) or
the wrong address (step 7).

---

## Flashing firmware from the new machine

Each table unit has its own build target, so the node identity comes from the
build rather than from an edited file:

```
pio run -e table01 -t upload --upload-port COM4    # ND-B1-01 / T-01
pio run -e table02 -t upload --upload-port COM5    # ND-B1-02 / T-02
```

Never flash `table02` onto the unit that is physically T-01. Two tables
reporting the same node id looks like one table teleporting between locations,
and nothing in the system will flag it.

To tell the boards apart before flashing, open the serial monitor and type
`show` — it reports which node id is running.

## Two things that surprise people

**There are two calibrations, and only one affects your data.** The `offset` and
`gain` you set over serial drive the `db=` figure in the serial monitor only.
Stored readings are calculated by the server from the `noise_sensor_calibrations`
table, using the raw ADC value the node sends. If the dashboard does not change
after calibrating over serial, this is why. The dump in step 3 carries the
server-side values.

**Flashing can erase a node's saved calibration.** The serial values live in
EEPROM and do not always survive an upload. Run `show` after flashing; if it
reports `offset=40 gain=1`, those are the defaults and need setting again. Your
recorded data is unaffected — that lives on the server.
