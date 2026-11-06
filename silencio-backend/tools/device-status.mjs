// What is actually online right now.
//
//   node tools/device-status.mjs
//
// The first thing to run when something looks wrong. Answers, in order: is the
// coordinator reporting, are the tables reporting, and is their calibration
// right — which is the usual reason a quiet room reads 92 dBA.

import { db } from "../db.js";

const ago = (s) =>
  s === null ? "never" : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;

console.log("\nCoordinators");
const coords = (await db.query(
  `SELECT coordinator_id, zone, building_id,
          ROUND(EXTRACT(EPOCH FROM (NOW() - last_seen)))::int AS secs,
          (SELECT COUNT(*)::int FROM devices d WHERE d.coordinator_id = c.coordinator_id) AS tables
   FROM coordinators c ORDER BY coordinator_id`)).rows;
if (!coords.length) console.log("  none registered");
for (const c of coords) {
  const up = c.secs !== null && c.secs < 90;
  console.log(`  ${up ? "UP  " : "DOWN"}  ${c.coordinator_id}  ${c.zone || "(no zone)"}  ${c.tables} table(s)  last seen ${ago(c.secs)}`);
}
console.log("  (a coordinator only checks in when it has a batch to send, so one");
console.log("   with no reporting tables looks down even when it is powered)");

console.log("\nTables");
const devs = (await db.query(
  `SELECT d.node_id, d.table_name, d.building_id, d.zone, d.online, d.disabled,
          ROUND(EXTRACT(EPOCH FROM (NOW() - d.last_seen)))::int AS secs,
          c.gain, c.calibration_offset,
          (SELECT COUNT(*)::int FROM noise_readings r
            WHERE r.node_id = d.node_id AND r.created_at > NOW() - INTERVAL '5 minutes') AS recent
   FROM devices d
   LEFT JOIN noise_sensor_calibrations c ON c.node_id = d.node_id
   ORDER BY d.building_id, d.table_name`)).rows;
if (!devs.length) console.log("  none registered");
for (const d of devs) {
  const state = d.disabled ? "DISABLED" : d.online ? "ONLINE  " : "offline ";
  console.log(`  ${state}  ${d.table_name.padEnd(6)} ${d.node_id.padEnd(11)} ${d.building_id}/${d.zone || "?"}`);
  console.log(`            last seen ${ago(d.secs)}, ${d.recent} reading(s) in 5 min`);
  if (d.gain === null) {
    console.log(`            NO CALIBRATION - readings will be wrong (expect ~92 dBA in a quiet room)`);
  } else if (Number(d.gain) === 1 && Number(d.calibration_offset) === 40) {
    console.log(`            calibration is at DEFAULTS (gain 1, offset 40) - not calibrated`);
  } else {
    console.log(`            calibration gain ${d.gain}, offset ${d.calibration_offset}`);
  }
}

const open = (await db.query(
  `SELECT COUNT(*)::int AS n FROM noise_violations WHERE addressed_at IS NULL`)).rows[0].n;
const total = (await db.query(`SELECT COUNT(*)::int AS n FROM noise_readings`)).rows[0].n;
console.log(`\n${total.toLocaleString()} readings stored, ${open} unaddressed violation(s)`);
if (open > 0) {
  console.log("  Unaddressed violations keep the table indicators lit. If these are");
  console.log("  left over from testing: node tools/clear-test-data.mjs --yes");
}

// The address the devices have to be pointed at.
const os = await import("node:os");
const nics = [];
for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
  if (/virtualbox|vmware|hyper-v|radmin|loopback|bluetooth|wsl|docker/i.test(name)) continue;
  for (const a of addrs || []) if (a.family === "IPv4" && !a.internal) nics.push(`${name}: ${a.address}`);
}
console.log(`\nThis machine: ${nics.join(", ") || "no network interface"}`);
console.log("  If the coordinator cannot reach it:  host <ip>  over its serial console\n");
process.exit(0);
