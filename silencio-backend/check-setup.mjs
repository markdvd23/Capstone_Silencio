// Preflight check for a machine that has just received a copy of this project.
//
//   node check-setup.mjs
//
// Run it BEFORE trying to start anything. Several files this project needs are
// gitignored — .env and the two firmware secrets.h — so a plain copy or clone
// produces a setup that looks complete and fails in ways that do not point at
// the cause. This names what is missing instead.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");

let failures = 0;
let warnings = 0;

const ok   = (m) => console.log(`  ok       ${m}`);
const bad  = (m, fix) => { failures++; console.log(`  MISSING  ${m}`); if (fix) console.log(`           -> ${fix}`); };
const warn = (m, fix) => { warnings++; console.log(`  warn     ${m}`); if (fix) console.log(`           -> ${fix}`); };

console.log("\n=== Runtime ===");
const major = Number(process.versions.node.split(".")[0]);
if (major >= 18) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node} is too old`, "install Node 18 or newer from nodejs.org");

console.log("\n=== Files that do not travel with the code ===");
const envPath = path.join(here, ".env");
if (fs.existsSync(envPath)) {
  ok(".env present");
} else {
  bad(".env is missing", "copy it from the original machine, or start from .env.example");
}

const secrets = [
  ["table unit", path.join(repo, "silencio-firmware", "table-unit", "src", "secrets.h")],
  ["coordinator", path.join(repo, "silencio-firmware", "zone-coordinator", "src", "secrets.h")],
];
for (const [label, p] of secrets) {
  if (fs.existsSync(p)) ok(`${label} secrets.h present`);
  else warn(`${label} secrets.h is missing`, "only needed if you will flash firmware from this machine");
}

console.log("\n=== Required settings ===");
if (fs.existsSync(envPath)) {
  const env = Object.fromEntries(
    fs.readFileSync(envPath, "utf8").split(/\r?\n/)
      .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, "")])
  );
  for (const key of ["DATABASE_URL", "JWT_SECRET", "INGEST_API_KEY"]) {
    if (env[key]) ok(`${key} is set`);
    else bad(`${key} is empty`, key === "INGEST_API_KEY"
      ? "devices will be rejected without it; must match INGEST_API_KEY in secrets.h"
      : "required");
  }

  // The single most common cross-machine mistake: the key in .env and the key
  // compiled into the firmware drift apart, and every device gets a silent 401.
  const fw = secrets.map(([, p]) => p).filter((p) => fs.existsSync(p));
  for (const p of fw) {
    const m = fs.readFileSync(p, "utf8").match(/#define\s+INGEST_API_KEY\s+"([^"]*)"/);
    const label = p.includes("zone-coordinator") ? "coordinator" : "table unit";
    if (!m) { warn(`${label} secrets.h has no INGEST_API_KEY`); continue; }
    if (env.INGEST_API_KEY && m[1] === env.INGEST_API_KEY) ok(`${label} API key matches .env`);
    else bad(`${label} API key does NOT match .env`, "devices will get 401; make them identical");
  }
} else {
  console.log("  (skipped — no .env to read)");
}

console.log("\n=== Dependencies ===");
for (const [label, dir] of [["backend", here], ["dashboard", path.join(repo, "silencio-dashboard")]]) {
  if (fs.existsSync(path.join(dir, "node_modules"))) ok(`${label} node_modules present`);
  else bad(`${label} dependencies not installed`, `cd ${path.relative(repo, dir) || "."} && npm install`);
}

console.log("\n=== Database ===");
try {
  const { db } = await import("./db.js");
  const r = await db.query("SELECT COUNT(*)::int c FROM devices");
  ok(`connected — ${r.rows[0].c} device(s) registered`);
  for (const t of ["users", "noise_readings", "training_samples", "noise_sensor_calibrations"]) {
    try {
      const n = await db.query(`SELECT COUNT(*)::int c FROM ${t}`);
      ok(`${t}: ${n.rows[0].c} row(s)`);
    } catch {
      bad(`table "${t}" is missing`, "restore the dump in backup/, or run schema.sql");
    }
  }
} catch (e) {
  bad(`cannot connect to PostgreSQL (${e.message})`,
      "check PostgreSQL is running and DATABASE_URL matches this machine");
}

console.log("\n=== This machine on the network ===");
const nics = [];
for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
  if (/virtualbox|vmware|hyper-v|radmin|loopback|bluetooth|wsl|docker/i.test(name)) continue;
  for (const a of addrs || []) if (a.family === "IPv4" && !a.internal) nics.push(`${name}: ${a.address}`);
}
if (nics.length) {
  for (const n of nics) ok(n);
  console.log("           the coordinator must be pointed at one of these:  host <ip>");
} else {
  warn("no network interface found", "devices will not be able to reach this machine");
}
warn("Windows Firewall blocks inbound port 4000 by default",
     'run once as admin: netsh advfirewall firewall add rule name="Silencio 4000" dir=in action=allow protocol=TCP localport=4000');

console.log(`\n${failures === 0 ? "READY" : `${failures} blocking problem(s)`}` +
            `${warnings ? `, ${warnings} warning(s)` : ""}\n`);
process.exit(failures === 0 ? 0 : 1);
