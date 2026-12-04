// Battery run times per table unit, for the manuscript's battery test.
//
// A run is an unbroken stretch of readings; it ends when the unit goes quiet
// for longer than POWER_RUN_GAP_SECONDS (default 10 min), i.e. it was switched
// off or its 18650 went flat. The run in progress is listed too.
//
//   node tools/battery-runs.mjs            all tables
//   node tools/battery-runs.mjs ND-B1-01   one table
import { db, pool } from "../db.js";

const node = process.argv[2] || null;
const fmt = (s) => `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
const when = (t) => new Date(t).toLocaleString();

try {
  const done = await db.query(
    `SELECT node_id, started_at, ended_at, seconds FROM device_power_runs
     WHERE $1::text IS NULL OR node_id = $1 ORDER BY node_id, started_at`, [node]);
  const live = await db.query(
    `SELECT node_id, power_on_at, last_seen, online,
            EXTRACT(EPOCH FROM last_seen - power_on_at)::int AS seconds
     FROM devices WHERE power_on_at IS NOT NULL AND ($1::text IS NULL OR node_id = $1)
     ORDER BY node_id`, [node]);
  if (!done.rows.length && !live.rows.length) console.log("No runs recorded yet.");
  for (const r of done.rows) {
    console.log(`${r.node_id}  ${fmt(r.seconds)}  ${when(r.started_at)} -> ${when(r.ended_at)}`);
  }
  for (const r of live.rows) {
    const state = r.online ? "still running" : "stopped, not yet filed";
    console.log(`${r.node_id}  ${fmt(r.seconds)}  ${when(r.power_on_at)} -> ${when(r.last_seen)}  (${state})`);
  }
} finally {
  await pool.end();
}
