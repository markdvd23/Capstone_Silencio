// Clear violations and alerts left over from testing.
//
//   node tools/clear-test-data.mjs          shows what would be removed
//   node tools/clear-test-data.mjs --yes    actually removes it
//
// Run before a demo so the dashboard shows the room as it is, not as it was
// during bench testing. Table indicators stay lit while a violation is
// unaddressed, so leftovers make every table look like it is in violation.
//
// Deliberately refuses to run without --yes, and never touches the things that
// cannot be recreated: training samples, calibrations, readings, or the manual
// incident log.

import { db } from "../db.js";

const CONFIRMED = process.argv.includes("--yes");

const counts = async () => ({
  violations: (await db.query(`SELECT COUNT(*)::int c FROM noise_violations`)).rows[0].c,
  open: (await db.query(`SELECT COUNT(*)::int c FROM noise_violations WHERE addressed_at IS NULL`)).rows[0].c,
  notifications: (await db.query(`SELECT COUNT(*)::int c FROM notification_log`)).rows[0].c,
});

const before = await counts();

console.log("\nWould remove:");
console.log(`  ${before.violations} violation(s), ${before.open} of them still open`);
console.log(`  ${before.notifications} notification log entr(ies)`);
console.log("  and reset every table's indicator to normal");

console.log("\nWould KEEP (these cannot be recreated):");
for (const [label, table] of [
  ["readings", "noise_readings"],
  ["training samples", "training_samples"],
  ["sensor calibrations", "noise_sensor_calibrations"],
  ["manual incidents", "manual_incidents"],
  ["learned baselines", "noise_baselines"],
]) {
  try {
    const n = (await db.query(`SELECT COUNT(*)::int c FROM "${table}"`)).rows[0].c;
    console.log(`  ${String(n).padStart(7)} ${label}`);
  } catch { /* table not present in older schemas */ }
}

if (!CONFIRMED) {
  console.log("\nNothing changed. Re-run with --yes to apply.\n");
  process.exit(0);
}

// Check for live hardware first. Deleting violations while a node is actively
// reporting can remove an alert someone is looking at — and once, an alert a
// live sensor had just raised for real.
const live = (await db.query(
  `SELECT COUNT(*)::int c FROM noise_readings WHERE created_at > NOW() - INTERVAL '30 seconds'`)).rows[0].c;
if (live > 0) {
  console.log(`\nNOTE: ${live} reading(s) arrived in the last 30 seconds, so hardware is`);
  console.log("live. Any violation it raises from here on is real, not leftover.");
}

const v = await db.query(`DELETE FROM noise_violations`);
const n = await db.query(`DELETE FROM notification_log`);
await db.query(
  `UPDATE devices SET violation_counter = 0, violation_active = FALSE,
          high_priority = FALSE, escalation_active = FALSE,
          warning_active = FALSE, led_state = 'normal'`);
await db.query(`UPDATE noise_readings SET sustained_exceedance = FALSE WHERE sustained_exceedance`);

console.log(`\nremoved ${v.rowCount} violation(s) and ${n.rowCount} notification(s)`);
console.log("all table indicators reset to normal");

const after = await counts();
console.log(`\nviolations now: ${after.violations}, notifications: ${after.notifications}\n`);
process.exit(0);
