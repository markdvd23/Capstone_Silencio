import { db } from "./db.js";
import { VIOLATION_OUTCOMES, FALSE_ALARM_OUTCOMES, resolveThreshold, loadNoiseSettings, loadRoomFloor } from "./noisePipeline.js";

export const BUILDINGS = [
  { id: "B1", name: "Building 1 Library", code: "Bldg 1" },
  { id: "B8", name: "Building 8 Library", code: "Bldg 8" },
  { id: "B9", name: "Building 9 SHS Library", code: "Bldg 9" },
];

const HOUR_BUCKETS = Array.from({ length: 24 }, (_, hour) => {
  const suffix = hour < 12 ? "a" : "p";
  const displayHour = hour % 12 || 12;
  return `${displayHour}${suffix}`;
});
const DAY_BUCKETS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FLOOR_LAYOUTS = {
  B1: {
    "T-01": { x: 180, y: 240 },
    "T-02": { x: 620, y: 240 },
  },
  B8: {
    "T-01": { x: 180, y: 240 },
    "T-02": { x: 620, y: 240 },
  },
  B9: {
    "T-01": { x: 180, y: 240 },
    "T-02": { x: 620, y: 240 },
  },
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function buildFloorLayout(buildingId, nodes, persisted = {}) {
  const base = FLOOR_LAYOUTS[buildingId] ? { ...FLOOR_LAYOUTS[buildingId] } : {};
  const floor = {};
  const tableCounts = {};

  nodes.forEach((node, index) => {
    const nodeKey = node.id;
    const tableKey = `legacy:${node.table}`;
    if (persisted[nodeKey]) {
      floor[nodeKey] = persisted[nodeKey];
      return;
    }

    const table = node.table;
    const basePos = persisted[tableKey] || base[table] || {
      x: 100 + (index % 4) * 160,
      y: 100 + Math.floor(index / 4) * 150,
    };

    const occurrence = tableCounts[table] || 0;
    const offsetX = (occurrence % 2) * 160;
    const offsetY = Math.floor(occurrence / 2) * 140;

    floor[nodeKey] = {
      x: basePos.x + offsetX,
      y: basePos.y + offsetY,
    };
    tableCounts[table] = occurrence + 1;
  });

  return floor;
}

async function buildAnalytics(buildingId) {
  const [hourResult, dayResult, tableResult, trendResult] = await Promise.all([
    db.query(`
      SELECT EXTRACT(HOUR FROM created_at)::int AS hour, COUNT(*)::int AS value
      FROM noise_readings
      WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'
      GROUP BY hour ORDER BY hour`, [buildingId]),
    db.query(`
      SELECT EXTRACT(ISODOW FROM created_at)::int AS day, COUNT(*)::int AS value
      FROM noise_readings
      WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '7 days'
      GROUP BY day ORDER BY day`, [buildingId]),
    db.query(`
      SELECT table_name AS table, COUNT(*)::int AS value
      FROM noise_readings
      WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
      GROUP BY table_name ORDER BY value DESC, table_name`, [buildingId]),
    db.query(`
      SELECT calibrated_dba
      FROM noise_readings
      WHERE building_id = $1
      ORDER BY created_at DESC
      LIMIT 20`, [buildingId]),
  ]);

  const hourMap = new Map(hourResult.rows.map((row) => [Number(row.hour), Number(row.value)]));
  const dayMap = new Map(dayResult.rows.map((row) => [Number(row.day), Number(row.value)]));
  const byHour = HOUR_BUCKETS.map((label, hour) => ({ h: label, v: hourMap.get(hour) || 0 }));
  const byDay = DAY_BUCKETS.map((label, index) => ({ d: label, v: dayMap.get(index + 1) || 0 }));
  const byTable = tableResult.rows.map((row) => ({ t: row.table, v: Number(row.value) }));
  const liveTrend = trendResult.rows.reverse().map((row, index) => ({
    t: index,
    dba: Number(row.calibrated_dba),
  }));

  return { byHour, byDay, byTable, liveTrend };
}

// How much of the building's real noise activity the sensors actually saw.
//
// Sensor-detected and staff-logged counts are deliberately kept apart rather
// than summed into one figure: a manual incident carries no false-alarm signal,
// so merging them would quietly corrupt the precision metric. Reported side by
// side, the gap between them is itself the finding — it measures where the
// hardware isn't.
async function buildCoverageStats(buildingId) {
  const [sensorRes, manualRes] = await Promise.all([
    db.query(
      `SELECT COUNT(*)::int AS total
       FROM noise_violations
       WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`,
      [buildingId]
    ),
    db.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE node_id IS NULL)::int AS no_sensor,
              COUNT(*) FILTER (WHERE source = 'student_complaint')::int AS complaints,
              COUNT(*) FILTER (WHERE source = 'staff_observation')::int AS observations,
              COUNT(*) FILTER (WHERE source = 'other')::int AS other,
              COUNT(*) FILTER (WHERE severity = 'high')::int AS serious
       FROM manual_incidents
       WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`,
      [buildingId]
    ),
  ]);

  const sensorDetected = Number(sensorRes.rows[0]?.total || 0);
  const m = manualRes.rows[0] || {};
  const staffLogged = Number(m.total || 0);
  const noSensor = Number(m.no_sensor || 0);
  const recorded = sensorDetected + staffLogged;

  return {
    sensorDetected,
    staffLogged,
    noSensor,
    recorded,
    // Null rather than 100% when nothing has been recorded — a system with no
    // data should not claim total coverage.
    detectionShare: recorded > 0 ? Number(((sensorDetected / recorded) * 100).toFixed(1)) : null,
    unmonitoredShare: recorded > 0 ? Number(((noSensor / recorded) * 100).toFixed(1)) : null,
    bySource: [
      { id: "student_complaint", label: "Student complaint", value: Number(m.complaints || 0) },
      { id: "staff_observation", label: "Staff noticed it", value: Number(m.observations || 0) },
      { id: "other", label: "Other", value: Number(m.other || 0) },
    ],
    serious: Number(m.serious || 0),
  };
}

// What resolved the alerts this building raised. `falseAlarmRate` is the share
// a human judged not to be real human noise — the precision of the detection
// pipeline, and the number to watch when tuning thresholds.
async function buildOutcomeStats(buildingId) {
  const result = await db.query(
    `SELECT outcome, COUNT(*)::int AS value
     FROM noise_violations
     WHERE building_id = $1
       AND outcome IS NOT NULL
       AND created_at >= NOW() - INTERVAL '30 days'
     GROUP BY outcome`,
    [buildingId]
  );

  const counts = new Map(result.rows.map((row) => [row.outcome, Number(row.value)]));
  const breakdown = VIOLATION_OUTCOMES.map((o) => ({
    id: o.id,
    label: o.label,
    value: counts.get(o.id) || 0,
    falseAlarm: o.counts_as_false_alarm,
  }));

  const classified = breakdown.reduce((sum, o) => sum + o.value, 0);
  const falseAlarms = breakdown
    .filter((o) => FALSE_ALARM_OUTCOMES.includes(o.id))
    .reduce((sum, o) => sum + o.value, 0);

  const pending = await db.query(
    `SELECT COUNT(*)::int AS value
     FROM noise_violations
     WHERE building_id = $1 AND addressed_at IS NOT NULL AND outcome IS NULL`,
    [buildingId]
  );

  return {
    breakdown,
    classified,
    falseAlarms,
    // Null rather than 0% when nothing has been classified — an untested
    // system should not report perfect precision.
    falseAlarmRate: classified > 0 ? Number(((falseAlarms / classified) * 100).toFixed(1)) : null,
    unclassified: Number(pending.rows[0]?.value || 0),
  };
}

// The admin's question is not "how loud is it now" — the staff console answers
// that, and answers it better because it can act. It is "is this system, and
// the team running it, actually working". These are the numbers for that.
async function buildAdminSummary(buildingId) {
  const [chronicRes, thisWeekRes, lastWeekRes, coordRes] = await Promise.all([
    // Tables that keep offending. A table raising alerts every day is usually a
    // furniture or signage problem, not a noise problem, and that is a decision
    // only an admin can make.
    db.query(`
      SELECT v.table_name, v.node_id, d.zone,
             COUNT(*)::int AS alerts,
             COUNT(DISTINCT DATE(v.created_at))::int AS active_days,
             MAX(v.created_at) AS last_alert
      FROM noise_violations v
      LEFT JOIN devices d ON d.node_id = v.node_id
      WHERE v.building_id = $1 AND v.created_at >= NOW() - INTERVAL '7 days'
      GROUP BY v.table_name, v.node_id, d.zone
      HAVING COUNT(*) >= 2
      ORDER BY alerts DESC, active_days DESC
      LIMIT 5`, [buildingId]),

    // Median, not mean: one alert left overnight drags an average into
    // uselessness, and the typical response is what says whether staffing works.
    db.query(`
      SELECT COUNT(*)::int AS raised,
             COUNT(*) FILTER (WHERE addressed_at IS NOT NULL)::int AS handled,
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(EPOCH FROM (addressed_at - created_at)) / 60.0
             ) FILTER (WHERE addressed_at IS NOT NULL) AS median_minutes
      FROM noise_violations
      WHERE building_id = $1 AND created_at >= NOW() - INTERVAL '7 days'`, [buildingId]),

    db.query(`
      SELECT COUNT(*)::int AS raised,
             COUNT(*) FILTER (WHERE addressed_at IS NOT NULL)::int AS handled,
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(EPOCH FROM (addressed_at - created_at)) / 60.0
             ) FILTER (WHERE addressed_at IS NOT NULL) AS median_minutes
      FROM noise_violations
      WHERE building_id = $1
        AND created_at >= NOW() - INTERVAL '14 days'
        AND created_at <  NOW() - INTERVAL '7 days'`, [buildingId]),

    // A coordinator that stops reporting takes its whole zone dark. That is one
    // gateway down, not N failed sensors, and it must not read as the latter.
    db.query(`
      SELECT c.coordinator_id, c.zone, c.last_seen,
             (c.last_seen > NOW() - INTERVAL '90 seconds') AS reporting,
             (SELECT COUNT(*)::int FROM devices d WHERE d.coordinator_id = c.coordinator_id) AS tables
      FROM coordinators c
      WHERE c.building_id = $1 OR c.building_id IS NULL
      ORDER BY c.coordinator_id`, [buildingId]),
  ]);

  // SQL returns NULL for the median when nothing was handled. Number(null) is
  // 0 and passes Number.isFinite, which would render "no alerts handled" as a
  // median response of 0 minutes — the most flattering possible reading of no
  // data. Reject null before coercing.
  const num = (v) =>
    v === null || v === undefined || v === "" ? null
      : Number.isFinite(Number(v)) ? Number(v)
      : null;
  const week = (r) => {
    const row = r.rows[0] || {};
    const median = num(row.median_minutes);
    return {
      raised: Number(row.raised || 0),
      handled: Number(row.handled || 0),
      medianMinutes: median === null ? null : Number(median.toFixed(1)),
    };
  };

  const current = week(thisWeekRes);
  const previous = week(lastWeekRes);

  // Only a comparison of two real numbers means anything. A week with no
  // handled alerts must read as "no data", never as an improvement.
  const responseDelta =
    current.medianMinutes !== null && previous.medianMinutes !== null
      ? Number((current.medianMinutes - previous.medianMinutes).toFixed(1))
      : null;

  const coordinators = coordRes.rows.map((row) => ({
    id: row.coordinator_id,
    zone: row.zone,
    reporting: Boolean(row.reporting),
    tables: Number(row.tables || 0),
    lastSeen: row.last_seen,
  }));

  return {
    chronicTables: chronicRes.rows.map((row) => ({
      table: row.table_name,
      node: row.node_id,
      zone: row.zone || "Unknown zone",
      alerts: Number(row.alerts),
      activeDays: Number(row.active_days),
      lastAlert: row.last_alert,
    })),
    response: {
      current,
      previous,
      deltaMinutes: responseDelta,
      // Outstanding work, not history: alerts raised this week nobody closed.
      outstanding: Math.max(0, current.raised - current.handled),
      handledShare: current.raised > 0
        ? Number(((current.handled / current.raised) * 100).toFixed(0))
        : null,
    },
    coordinators: {
      total: coordinators.length,
      reporting: coordinators.filter((c) => c.reporting).length,
      list: coordinators,
    },
  };
}

// `dba` is null when a node has never reported or its last reading predates the
// offline sweep. The dashboard renders that as "—"; it must never be a made-up
// number, or a dead sensor looks like a quiet table.
// `baseline` is the live room floor (loadRoomFloor) - the same figure the
// ingest path decides with, so the limit shown is the limit applied.
function normalizeNode(row, noiseSettings, baseline) {
  const storedDba = Number(row.latest_calibrated_dba);
  const hasReading = Number.isFinite(storedDba);

  const threshold = resolveThreshold(baseline, noiseSettings);

  return {
    baselineDba: baseline ? Number(baseline.median.toFixed(1)) : null,
    baselineSamples: baseline?.sampleCount || 0,
    effectiveThreshold: threshold.value,
    thresholdSource: threshold.source,
    snoozed: Boolean(row.snoozed),
    snoozeReason: row.snoozed ? row.snooze_reason : null,
    snoozedBy: row.snoozed ? row.snoozed_by : null,
    snoozedUntil: row.snoozed ? row.snoozed_until : null,
    id: row.node_id,
    table: row.table_name,
    building: row.building_id,
    zone: row.zone,
    // Which floor the table stands on. Null while a device has not been placed
    // on one, which is normal for a building that only has a single floor.
    floorId: row.floor_id === null || row.floor_id === undefined ? null : String(row.floor_id),
    dba: hasReading ? clamp(storedDba, 30, 110) : null,
    hasReading,
    rawAdc: Number.isFinite(Number(row.latest_raw_adc)) ? Number(row.latest_raw_adc) : null,
    rmsDba: Number.isFinite(Number(row.latest_moving_average_dba)) ? Number(row.latest_moving_average_dba) : null,
    readingAt: row.latest_reading_at || null,
    // battery is deliberately NOT exposed. The ESP8266 has one ADC and the
    // microphone occupies it, so no node can measure its own supply — the
    // column only ever holds a value an admin typed or a default nobody chose.
    // The current row still carries 92 from seed data that was removed. Shipping
    // it invites a future battery indicator to bind to a fabricated number,
    // which matters more now that the nodes are moving to battery power. If
    // hardware ever reports a real level, add it back here explicitly.
    online: row.online,
    disabled: Boolean(row.disabled),
    ledState: row.led_state || "normal",
    lastSeen: row.last_seen || null,
  };
}

function emptyPayload(building) {
  return {
    building,
    nodes: [],
    floor: {},
    floors: [],
    violations: [],
    analytics: {
      byHour: HOUR_BUCKETS.map((h) => ({ h, v: 0 })),
      byDay: DAY_BUCKETS.map((d) => ({ d, v: 0 })),
      byTable: [],
      liveTrend: [],
      weights: [0.10, 0.30, 0.60],
      timeWeightedAverage: null,
      busiestZone: null,
      averageResponseTime: null,
      outcomes: {
        breakdown: VIOLATION_OUTCOMES.map((o) => ({ id: o.id, label: o.label, value: 0, falseAlarm: o.counts_as_false_alarm })),
        classified: 0,
        falseAlarms: 0,
        falseAlarmRate: null,
        unclassified: 0,
      },
      coverage: {
        sensorDetected: 0, staffLogged: 0, noSensor: 0, recorded: 0,
        detectionShare: null, unmonitoredShare: null, serious: 0,
        bySource: [
          { id: "student_complaint", label: "Student complaint", value: 0 },
          { id: "staff_observation", label: "Staff noticed it", value: 0 },
          { id: "other", label: "Other", value: 0 },
        ],
      },
    },
    summary: {
      chronicTables: [],
      response: {
        current: { raised: 0, handled: 0, medianMinutes: null },
        previous: { raised: 0, handled: 0, medianMinutes: null },
        deltaMinutes: null,
        outstanding: 0,
        handledShare: null,
      },
      coordinators: { total: 0, reporting: 0, list: [] },
    },
    settings: { threshold: 43, sensitivity: 600 },
    degraded: true,
  };
}

export async function listBuildings() {
  try {
    const r = await db.query("SELECT id, name, code FROM buildings ORDER BY id");
    return r.rows.map((row) => ({ id: row.id, name: row.name, code: row.code }));
  } catch (e) {
    console.error("listBuildings failed, serving the static building list:", e.message);
    return BUILDINGS;
  }
}

export async function getDashboardData(buildingId) {
  let building;
  try {
    const buildingRes = await db.query("SELECT id, name, code FROM buildings WHERE id = $1", [buildingId]);
    if (buildingRes.rows.length === 0) return null;
    building = buildingRes.rows[0];
  } catch (e) {
    console.error(`getDashboardData: could not resolve building ${buildingId}:`, e.message);
    const known = BUILDINGS.find((b) => b.id === buildingId);
    return known ? emptyPayload(known) : null;
  }

  try {
    const [devicesRes, floorRes, settingsRes, floorsRes] = await Promise.all([
      db.query(
        `SELECT d.node_id, d.table_name, d.zone, d.building_id, d.battery, d.online, d.disabled,
                d.last_seen, d.led_state, d.floor_id,
                d.snooze_reason, d.snoozed_by, d.snoozed_until,
                (d.snoozed_until IS NOT NULL AND d.snoozed_until > NOW()) AS snoozed,
                latest.raw_adc AS latest_raw_adc,
                latest.calibrated_dba AS latest_calibrated_dba,
                latest.moving_average_dba AS latest_moving_average_dba,
                latest.created_at AS latest_reading_at
         FROM devices d
         LEFT JOIN LATERAL (
           SELECT raw_adc, calibrated_dba, moving_average_dba, created_at
           FROM noise_readings
           WHERE node_id = d.node_id
           ORDER BY created_at DESC
           LIMIT 1
         ) latest ON TRUE
         WHERE d.building_id = $1
         ORDER BY d.table_name, d.node_id`,
        [buildingId]
      ),
      db.query("SELECT node_id, table_name, x, y FROM floor_positions WHERE building_id = $1", [buildingId]),
      db.query("SELECT threshold, sensitivity FROM settings ORDER BY updated_at DESC LIMIT 1"),
      db.query("SELECT id, name, level FROM floors WHERE building_id = $1 ORDER BY level, name", [buildingId]),
    ]);

    const noiseSettings = await loadNoiseSettings();
    const floors = await Promise.all(devicesRes.rows.map((row) => loadRoomFloor(row.node_id)));
    const nodes = devicesRes.rows.map((row, i) => normalizeNode(row, noiseSettings, floors[i]));
    const persistedFloor = floorRes.rows.reduce((acc, row) => {
      if (row.node_id) {
        acc[row.node_id] = { x: Number(row.x), y: Number(row.y) };
      } else {
        const table = row.table_name;
        if (!acc[`legacy:${table}`]) {
          acc[`legacy:${table}`] = { x: Number(row.x), y: Number(row.y) };
        }
      }
      return acc;
    }, {});
    const threshold = settingsRes.rows[0]?.threshold ?? 43;
    const sensitivity = settingsRes.rows[0]?.sensitivity ?? 600;
    const floor = buildFloorLayout(buildingId, nodes, persistedFloor);

    const [analytics, violationResult, responseRes, outcomes, coverage, summary] = await Promise.all([
      buildAnalytics(buildingId),
      db.query(`
        SELECT v.id, v.node_id, v.table_name, v.building_id, d.zone, v.dba,
               v.duration_ms, v.high_priority, v.created_at, v.addressed_at,
               v.action_note, v.acknowledged_by, v.outcome,
               d.violation_counter
        FROM noise_violations v
        LEFT JOIN devices d ON d.node_id = v.node_id
        WHERE v.building_id = $1
        ORDER BY v.created_at DESC
        LIMIT 200`, [buildingId]),
      // Response time is ack time minus raise time. Averaging "minutes since
      // raised" instead would just measure how old the alerts are.
      db.query(`
        SELECT AVG(EXTRACT(EPOCH FROM (addressed_at - created_at)) / 60.0)::float AS minutes
        FROM noise_violations
        WHERE building_id = $1
          AND addressed_at IS NOT NULL
          AND created_at >= NOW() - INTERVAL '30 days'`, [buildingId]),
      buildOutcomeStats(buildingId),
      buildCoverageStats(buildingId),
      buildAdminSummary(buildingId),
    ]);

    const violations = violationResult.rows.map((row) => ({
      id: row.id,
      key: `V-${building.id}-${row.id}`,
      node: row.node_id,
      table: row.table_name,
      building: row.building_id,
      zone: row.zone || "Unknown zone",
      dba: Number(row.dba),
      dur: Math.round(Number(row.duration_ms || 0) / 1000),
      ago: Math.max(0, Math.round((Date.now() - new Date(row.created_at).getTime()) / 60000)),
      ack: Boolean(row.addressed_at),
      handledBy: row.acknowledged_by || null,
      outcome: row.outcome || null,
      outcomeLabel: VIOLATION_OUTCOMES.find((o) => o.id === row.outcome)?.label || null,
      note: row.action_note || null,
      at: row.created_at,
      addressedAt: row.addressed_at || null,
      escalationCount: Number(row.violation_counter || 1),
      highPriority: Boolean(row.high_priority),
    }));

    const zoneViolationCounts = violations.reduce((acc, violation) => {
      const node = nodes.find((candidate) => candidate.id === violation.node);
      const zone = node?.zone || violation.zone;
      acc[zone] = (acc[zone] || 0) + 1;
      return acc;
    }, {});

    const busiestZone = Object.entries(zoneViolationCounts)
      .sort((a, b) => b[1] - a[1])[0]?.[0] ||
      Object.entries(nodes.reduce((acc, node) => {
        acc[node.zone] = (acc[node.zone] || 0) + 1;
        return acc;
      }, {})).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

    const avgMinutes = responseRes.rows[0]?.minutes;
    const averageResponseTime = Number.isFinite(Number(avgMinutes)) ? Math.round(Number(avgMinutes)) : null;

    // Weighted toward the newest sample. Needs three real readings — padding
    // with the threshold would invent a number that reads as "at the limit".
    const weights = [0.10, 0.30, 0.60];
    const lastThree = analytics.liveTrend.slice(-3).map((point) => point.dba);
    const timeWeightedAverage = lastThree.length === weights.length
      ? Number(lastThree.reduce((sum, value, i) => sum + value * weights[i], 0).toFixed(2))
      : null;

    return {
      building: { id: building.id, name: building.name, code: building.code },
      nodes,
      floor,
      // The floors this building has, so the floor map can offer a chooser
      // instead of drawing two levels' worth of tables on top of each other.
      floors: floorsRes.rows.map((row) => ({
        id: String(row.id),
        name: row.name,
        level: Number(row.level),
      })),
      violations,
      analytics: { ...analytics, weights, timeWeightedAverage, busiestZone, averageResponseTime, outcomes, coverage },
      summary,
      settings: {
        threshold,
        sensitivity,
        adaptiveBaselineEnabled: noiseSettings.adaptive_baseline_enabled,
        baselineMinSamples: noiseSettings.baseline_min_samples,
      },
    };
  } catch (e) {
    console.error(`getDashboardData failed for ${buildingId}:`, e);
    return emptyPayload({ id: building.id, name: building.name, code: building.code });
  }
}
