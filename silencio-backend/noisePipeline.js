import { db } from "./db.js";

// What actually resolved an alert. Staff pick one when marking it handled, so
// the system records an outcome rather than just "someone clicked the button".
//
// `counts_as_false_alarm` drives the precision metric: alerts the pipeline
// raised that a human judged not to be real human noise. That number is the
// feedback signal for tuning thresholds and the classifier.
export const VIOLATION_OUTCOMES = [
  { id: "already_quiet", label: "Quiet again on its own", counts_as_false_alarm: false },
  { id: "announcement_made", label: "Announcement from the desk", counts_as_false_alarm: false },
  { id: "staff_approached", label: "Spoke to the table", counts_as_false_alarm: false },
  { id: "escalated_to_guard", label: "Escalated to security", counts_as_false_alarm: false },
  { id: "equipment_noise", label: "Equipment / aircon noise", counts_as_false_alarm: true },
  { id: "false_alarm", label: "False alarm", counts_as_false_alarm: true },
];

const OUTCOME_IDS = new Set(VIOLATION_OUTCOMES.map((o) => o.id));

export function isValidOutcome(value) {
  return OUTCOME_IDS.has(String(value));
}

export const FALSE_ALARM_OUTCOMES = VIOLATION_OUTCOMES
  .filter((o) => o.counts_as_false_alarm)
  .map((o) => o.id);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function numeric(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value, places = 2) {
  return Number(Number(value).toFixed(places));
}

export async function loadNoiseSettings() {
  const result = await db.query(`
    SELECT threshold, recovery_threshold, sensitivity, ma_window_size,
           sample_interval_ms, min_activity_duration_ms, max_activity_duration_ms,
           human_gap_ms, zcr_variability_threshold, envelope_cv_threshold,
           activity_window_ms, adaptive_baseline_enabled, adaptive_baseline_k,
           baseline_min_samples, baseline_window_days, speech_score_threshold
    FROM settings
    ORDER BY updated_at DESC
    LIMIT 1
  `);
  const row = result.rows[0] || {};
  return {
    // Synthetic separation put speech at 0.92+ and the worst non-speech case
    // (a door slam) at 0.42, so 0.65 sits in clear air between them.
    speech_score_threshold: numeric(row.speech_score_threshold, 0.65),
    adaptive_baseline_enabled: row.adaptive_baseline_enabled !== false,
    adaptive_baseline_k: numeric(row.adaptive_baseline_k, 3),
    baseline_min_samples: Math.max(30, Math.round(numeric(row.baseline_min_samples, 200))),
    baseline_window_days: Math.max(1, Math.round(numeric(row.baseline_window_days, 14))),
    threshold: numeric(row.threshold, 43),
    recovery_threshold: numeric(row.recovery_threshold, 48),
    sensitivity: numeric(row.sensitivity, 600),
    ma_window_size: Math.max(1, Math.round(numeric(row.ma_window_size, 5))),
    sample_interval_ms: Math.max(1, Math.round(numeric(row.sample_interval_ms, 200))),
    min_activity_duration_ms: Math.max(0, Math.round(numeric(row.min_activity_duration_ms, 1500))),
    max_activity_duration_ms: Math.max(0, Math.round(numeric(row.max_activity_duration_ms, 3000))),
    human_gap_ms: Math.max(0, Math.round(numeric(row.human_gap_ms, 500))),
    zcr_variability_threshold: numeric(row.zcr_variability_threshold, 0.15),
    envelope_cv_threshold: numeric(row.envelope_cv_threshold, 0.25),
    activity_window_ms: Math.max(1, Math.round(numeric(row.activity_window_ms, 2000))),
  };
}

// ============ ADAPTIVE BASELINE ============
//
// A fixed threshold treats every table the same. In practice a Silent Study
// carrel sits near 32 dBA while a table by the entrance sits near 50 — so one
// number either floods the noisy zone with alerts or goes deaf in the quiet
// one. Instead, learn what "normal" is for each node at each hour of the day
// and alert on departures from that.
//
// Median and IQR rather than mean and standard deviation: the readings we are
// summarising *contain* the noise events we want to detect, and a handful of
// loud outliers would drag a mean upward and teach the system that shouting is
// normal. Median and IQR barely move. Confirmed-violation readings are also
// excluded outright.
//
// These hourly profiles are now a record of how each table's noise varies over
// the day (the Analytics page). Detection uses the live room floor below.

export async function recomputeBaselines(windowDays = 14) {
  const result = await db.query(
    `INSERT INTO noise_baselines (node_id, hour_of_day, sample_count, median_dba, iqr_dba, updated_at)
     SELECT node_id,
            EXTRACT(HOUR FROM created_at)::int AS hour_of_day,
            COUNT(*)::int AS sample_count,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY calibrated_dba::double precision) AS median_dba,
            percentile_cont(0.75) WITHIN GROUP (ORDER BY calibrated_dba::double precision)
              - percentile_cont(0.25) WITHIN GROUP (ORDER BY calibrated_dba::double precision) AS iqr_dba,
            NOW()
     FROM noise_readings
     WHERE created_at >= NOW() - ($1 * INTERVAL '1 day')
       AND NOT COALESCE(sustained_exceedance, FALSE)
       AND NOT COALESCE(snoozed, FALSE)
     GROUP BY node_id, hour_of_day
     ON CONFLICT (node_id, hour_of_day) DO UPDATE SET
       sample_count = EXCLUDED.sample_count,
       median_dba = EXCLUDED.median_dba,
       iqr_dba = EXCLUDED.iqr_dba,
       updated_at = NOW()
     RETURNING node_id`,
    [windowDays]
  );
  return result.rowCount;
}

// The hour is always derived in SQL. Baselines are keyed by
// EXTRACT(HOUR FROM created_at), so asking Node for the hour instead would read
// the wrong profile whenever the app server and the database disagree about the
// timezone — silently, and only in deployment.
export async function loadBaseline(nodeId, hourOfDay = null) {
  const result = await db.query(
    `SELECT sample_count, median_dba, iqr_dba, updated_at
     FROM noise_baselines
     WHERE node_id = $1
       AND hour_of_day = COALESCE($2::int, EXTRACT(HOUR FROM NOW())::int)`,
    [nodeId, hourOfDay]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    sampleCount: Number(row.sample_count),
    median: numeric(row.median_dba),
    iqr: numeric(row.iqr_dba),
    updatedAt: row.updated_at,
  };
}

// ============ LIVE ROOM FLOOR ============
//
// The hourly profile above learns slowly - fourteen days of history - and it
// learns the wrong thing when a node is carried between rooms: this one's
// history mixes a quiet bedroom (30 dBA), a terrace, and the library. What
// actually decides whether a table is "loud" is how loud the room is right now.
//
// Measured on 19 Sep in the Building 1 library: the room's own background rose
// from ~37 dBA at 9 AM to ~43 by 11 AM as it filled up. Against a fixed 37 every
// reading was "loud", other tables' conversations carried over, and the table
// stayed red with nobody at it talking.
//
// So the floor is the quiet end of this table's own last ten minutes: the 10th
// percentile. A low percentile, not a median, because the window contains the
// conversations being detected - a table talking without pause for ten minutes
// still leaves the gaps between sentences at the bottom of the distribution,
// so its own talking does not teach the system that talking is normal.
const ROOM_WINDOW_MINUTES = 10;
const ROOM_PERCENTILE = 0.10;
// Two minutes of readings at one every two seconds. Fewer, and one quiet or
// loud moment decides the floor.
const ROOM_MIN_SAMPLES = 60;
// Fewer readings than ROOM_MIN_SAMPLES still say more about the room than the
// fixed threshold does; about 15 s at one reading a second.
const ROOM_WARMUP_MIN_SAMPLES = 15;
// Talking at the table measured 5-10 dB over the room's floor.
const ROOM_MARGIN_DBA = 5;
// The MAX9814's automatic gain holds speech at the table to ~52-53 dBA on this
// scale however loud it is. A threshold above 49 could never be crossed, and
// the table would go silently deaf in a loud room rather than keep working.
const ROOM_CEILING_DBA = 49;
const ROOM_CACHE_MS = 15000;
const roomFloorCache = new Map();

// Cached for fifteen seconds: readings arrive every two, and a floor over ten
// minutes does not move meaningfully between them.
export async function loadRoomFloor(nodeId) {
  const cached = roomFloorCache.get(nodeId);
  if (cached && Date.now() - cached.at < ROOM_CACHE_MS) return cached.value;

  const result = await db.query(
    `SELECT COUNT(*)::int AS sample_count,
            percentile_cont($3::float8) WITHIN GROUP (ORDER BY calibrated_dba::double precision) AS floor_dba
     FROM noise_readings
     WHERE node_id = $1
       AND created_at >= NOW() - ($2 * INTERVAL '1 minute')
       AND NOT COALESCE(snoozed, FALSE)`,
    [nodeId, ROOM_WINDOW_MINUTES, ROOM_PERCENTILE]
  );
  const row = result.rows[0];
  const value = row && row.floor_dba !== null
    ? { sampleCount: Number(row.sample_count), median: numeric(row.floor_dba), iqr: 0 }
    : null;
  roomFloorCache.set(nodeId, { at: Date.now(), value });
  return value;
}

// The fixed threshold acts as a FLOOR: the room can raise the bar when it gets
// busy, but never lower it. Turning this on can therefore only ever reduce
// alerts, never create new ones — which is what makes it safe to enable on a
// system already in use.
//
// `baseline` is the live room floor from loadRoomFloor; `median` holds the
// floor level so callers that display a "usual level" keep working.
export function resolveThreshold(baseline, settings) {
  const fixed = settings.threshold;

  if (!settings.adaptive_baseline_enabled) {
    return { value: fixed, source: "fixed", baseline: null };
  }
  if (!baseline || baseline.sampleCount < ROOM_MIN_SAMPLES) {
    // Warm-up. This used to fall back to the fixed 37, below a library's own
    // floor (~41 on 9 Dec 2026), so a unit switched on there raised alerts in
    // its first minutes with no one talking at the table (15:23, 15:24, 15:26).
    // Now: the floor of the readings so far once there are a few, and until
    // then only the ceiling, which table talk still reaches (the AGC holds it
    // at ~52-53). Both are at or above the fixed value, so warm-up can only
    // remove alerts. Replay of 9 Dec: start-up 3 -> 0 alerts, talk 9 -> 9.
    const seen = baseline?.sampleCount || 0;
    const ceiling = Math.max(fixed, ROOM_CEILING_DBA);
    const value = seen >= ROOM_WARMUP_MIN_SAMPLES
      ? clamp(baseline.median + ROOM_MARGIN_DBA, fixed, ceiling)
      : ceiling;
    return {
      value: Number(value.toFixed(1)),
      source: "learning",
      baseline,
      samplesNeeded: ROOM_MIN_SAMPLES - (baseline?.sampleCount || 0),
    };
  }

  const learned = baseline.median + ROOM_MARGIN_DBA;
  const value = clamp(learned, fixed, Math.max(fixed, ROOM_CEILING_DBA));

  return {
    value: Number(value.toFixed(1)),
    source: value > fixed ? "adaptive" : "fixed",
    baseline,
    learned: Number(learned.toFixed(1)),
  };
}

export async function getSensorCalibration(nodeId, buildingId, tableName) {
  const result = await db.query(
    `SELECT gain, calibration_offset, min_dba, max_dba
     FROM noise_sensor_calibrations
     WHERE node_id = $1`,
    [nodeId]
  );
  const row = result.rows[0] || {};
  return {
    nodeId,
    buildingId,
    tableName,
    gain: numeric(row.gain, 1),
    offset: numeric(row.calibration_offset, 40),
    minDba: numeric(row.min_dba, 30),
    maxDba: numeric(row.max_dba, 110),
  };
}

export function calibrateAdcReading(rawAdc, calibration) {
  const amplitude = Math.max(0.1, numeric(rawAdc));
  const referenceAmplitude = Math.max(0.1, calibration.gain);
  const value = calibration.offset + (20 * Math.log10(amplitude / referenceAmplitude));
  return round(clamp(value, calibration.minDba, calibration.maxDba));
}

// ============ SPEECH DETECTION ============
//
// The requirement is "conversational noise only" — a dropped book or a scraping
// chair must not raise an alert. Loudness alone cannot do that, and neither can
// zero-crossing rate: both a conversation and a slammed door are "not steady".
//
// What separates them is RHYTHM. Speech is syllables, and syllables arrive at
// roughly 3-8 per second in every language. So the loudness of a talking table
// rises and falls several times a second, continuously, for as long as the
// conversation lasts. A dropped book is one spike. A chair scrape is one burst.
// An air-conditioner is flat.
//
// The node sends an "envelope" — how loud it was in each short slice of the last
// second. We measure how much of that envelope's movement sits in the 3-8 Hz
// syllable band. High share = someone is talking.

// The node samples one loudness value every 20ms.
export const ENVELOPE_HZ = 50;
// A full second, so the DFT resolves 1 Hz bins and the 3-8 Hz band is real
// rather than smeared across two coarse bins.
export const ENVELOPE_SAMPLES = 50;
const SPEECH_BAND_LOW_HZ = 3;
const SPEECH_BAND_HIGH_HZ = 8;

// Thresholds below are fitted to REAL recordings from ND-B1-01, not synthetic
// signals. Measured values, MAX9814 on a NodeMCU:
//
//   sample        band   depth  active  medRatio
//   talking 1     0.275  3.36   0.52    0.25
//   talking 2     0.503  1.05   1.00    0.65
//   talking 3     0.519  1.50   0.74    0.72
//   single bang   0.489  6.13   0.18    0.06
//   single bang   0.481  8.45   0.10    0.03
//   aircon (syn)  0.18   0.08   -       -
//
// A single impact fails on BOTH `active` and `medianRatio` with a wide margin:
// it is silence plus one spike, so most of the second is empty and the median
// sits on the noise floor. Speech is continuous, so both stay high.
//
// KNOWN LIMIT: repeated rhythmic impacts — clapping, tapping a glass — pass all
// of these. Their envelope is genuinely identical to speech; the difference is
// spectral (speech is harmonic, a clap is broadband) and the envelope discards
// that. Separating those needs FFT on the raw audio, not the envelope.
// Measured: repeated claps scored band 0.521 / depth 1.25 / active 0.98 —
// indistinguishable from talking on every envelope feature.

// Fitted by grid search over 36 labelled recordings from ND-B1-01
// (14 speech, 8 single impact, 8 repeated impact, 6 room ambient), maximising
// balanced accuracy. Result on that set: 9/14 speech detected, 22/22 non-speech
// rejected — zero false alarms.
//
// Depth does most of the work and was the surprise: room ambient never exceeded
// 1.08 while speech ran to 5.21. An earlier guess of 0.30 let ambient through on
// 7 of 22 samples.
//
// Biased deliberately toward NO FALSE ALARMS rather than catching every second
// of speech. A violation needs sustained exceedance across several readings, so
// missing a third of individual seconds still catches a real conversation; a
// third of ambient seconds firing alerts would make staff ignore the system.
const MIN_MODULATION_DEPTH = 1.20;
// Share of the second that is actually loud. Rejects impulses: a single bang
// measured 0.14-0.20, repeated claps 0.04-0.10, speech 0.72-1.00.
const MIN_ACTIVE_FRACTION = 0.30;
// Median relative to peak. An impulse leaves the median on the noise floor.
const MIN_MEDIAN_RATIO = 0.05;
// Syllable-band share. Weak alone, kept as a guard against slow drift.
const MIN_BAND_RATIO = 0.10;
// A slice counts as "active" above this fraction of the loudest slice.
const ACTIVE_LEVEL = 0.25;

// The same four numbers, exposed so the evaluation endpoint can report what is
// actually deployed. Derived from the constants above rather than copied, so a
// change here cannot silently disagree with what the classifier does.
export const SPEECH_THRESHOLDS = Object.freeze({
  mod: MIN_MODULATION_DEPTH,
  active: MIN_ACTIVE_FRACTION,
  median: MIN_MEDIAN_RATIO,
  band: MIN_BAND_RATIO,
});

// Single-frequency DFT magnitude (Goertzel). Cheaper and clearer than a full
// FFT when only six bins are needed.
function goertzelMagnitude(samples, freqHz, sampleHz) {
  const k = (2 * Math.PI * freqHz) / sampleHz;
  const coeff = 2 * Math.cos(k);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (const value of samples) {
    s0 = value + (coeff * s1) - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt((s1 * s1) + (s2 * s2) - (coeff * s1 * s2));
}

// Returns a 0..1 score for "this looks like conversation", plus the pieces it
// was built from so a reading can be explained after the fact.
export function analyseEnvelope(envelope, sampleHz = ENVELOPE_HZ) {
  const values = Array.isArray(envelope)
    ? envelope.map(Number).filter(Number.isFinite)
    : [];

  if (values.length < 16) {
    return { usable: false, reason: "envelope too short", speechScore: 0 };
  }

  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  if (mean <= 0) {
    return { usable: false, reason: "silent envelope", speechScore: 0 };
  }

  // How deeply the loudness swings, relative to its own average. A flat hum
  // scores near zero however loud it is.
  const min = Math.min(...values);
  const max = Math.max(...values);
  const modulationDepth = (max - min) / mean;

  // Two shape measures that catch what modulation depth cannot: a single loud
  // event has a huge depth but is mostly silence.
  const activeFraction = values.filter((v) => v > ACTIVE_LEVEL * max).length / values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const medianRatio = max > 0 ? median / max : 0;

  // Remove the DC level so the DFT sees only the movement, not the loudness.
  const centred = values.map((v) => v - mean);
  const totalEnergy = centred.reduce((sum, v) => sum + (v * v), 0);
  if (totalEnergy <= 0) {
    return { usable: false, reason: "flat envelope", speechScore: 0 };
  }

  // Energy inside the syllable band, and which rate dominates.
  let bandEnergy = 0;
  let dominantHz = 0;
  let dominantMag = 0;
  for (let hz = SPEECH_BAND_LOW_HZ; hz <= SPEECH_BAND_HIGH_HZ; hz += 1) {
    const magnitude = goertzelMagnitude(centred, hz, sampleHz);
    bandEnergy += magnitude * magnitude;
    if (magnitude > dominantMag) {
      dominantMag = magnitude;
      dominantHz = hz;
    }
  }

  // Everything the DFT can see, for a fair denominator.
  let spectrumEnergy = 0;
  const nyquist = Math.floor(sampleHz / 2);
  for (let hz = 1; hz <= nyquist; hz += 1) {
    const magnitude = goertzelMagnitude(centred, hz, sampleHz);
    spectrumEnergy += magnitude * magnitude;
  }

  const bandRatio = spectrumEnergy > 0 ? bandEnergy / spectrumEnergy : 0;

  // Every criterion must hold. They fail on different things, which is the
  // point: no single one separates speech from all the noise a library makes.
  const checks = [
    { name: "steady noise or silence", ok: modulationDepth >= MIN_MODULATION_DEPTH },
    { name: "single impact, not sustained", ok: activeFraction >= MIN_ACTIVE_FRACTION },
    { name: "spike on a silent floor", ok: medianRatio >= MIN_MEDIAN_RATIO },
    { name: "no syllable-rate movement", ok: bandRatio >= MIN_BAND_RATIO },
  ];
  const failed = checks.find((c) => !c.ok);

  return {
    usable: true,
    // Kept as the headline number for continuity and analytics, but the verdict
    // below is what the pipeline acts on.
    speechScore: Number(bandRatio.toFixed(4)),
    isDisturbance: !failed,
    rejectedBecause: failed ? failed.name : null,
    bandRatio: Number(bandRatio.toFixed(4)),
    modulationDepth: Number(modulationDepth.toFixed(4)),
    activeFraction: Number(activeFraction.toFixed(4)),
    medianRatio: Number(medianRatio.toFixed(4)),
    dominantHz,
    samples: values.length,
  };
}

// Zero-crossing rate and envelope coefficient of variation over a raw burst.
// Speech swings around its own mean far more than a fan or an air-con hum, so
// a high value on either metric is our "this is a person, not the building"
// signal.
export function computeWaveformMetrics(samples) {
  const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
  const absolute = samples.map((sample) => Math.abs(sample - mean));
  const envelopeMean = absolute.reduce((sum, sample) => sum + sample, 0) / absolute.length;
  const envelopeVariance = absolute.reduce((sum, sample) => sum + ((sample - envelopeMean) ** 2), 0) / absolute.length;
  const envelopeCv = envelopeMean ? Math.sqrt(envelopeVariance) / envelopeMean : 0;

  let crossings = 0;
  for (let index = 1; index < samples.length; index += 1) {
    const before = samples[index - 1];
    const after = samples[index];
    if ((before < mean && after >= mean) || (before >= mean && after < mean)) {
      crossings += 1;
    }
  }

  return { zcr: crossings / (samples.length - 1), envelopeCv };
}

// Decides whether a reading is a conversation.
//
// Three tiers, best first:
//   1. `envelope`  — a second of loudness samples. Syllable-rhythm analysis.
//                    This is the only one that can actually reject a dropped
//                    book, so it is what the table nodes should send.
//   2. zcr / envelopeCv — the older "is it steady?" heuristic. Rejects fans and
//                    air-con, but passes any impulse. Kept so existing nodes
//                    keep working while firmware is rolled out.
//   3. neither     — bare threshold. Anything loud counts.
export async function classifyAcousticActivity({ envelope, rawSamples, zcr, envelopeCv, calibratedDba, settings }) {
  const aboveThreshold = calibratedDba >= settings.threshold;

  // Tier 1 — envelope shape.
  const analysis = analyseEnvelope(envelope);
  if (analysis.usable) {
    return {
      isHumanActivity: aboveThreshold && analysis.isDisturbance,
      rejectedBecause: aboveThreshold ? analysis.rejectedBecause : "below threshold",
      speechScore: analysis.speechScore,
      bandRatio: analysis.bandRatio,
      modulationDepth: analysis.modulationDepth,
      activeFraction: analysis.activeFraction,
      medianRatio: analysis.medianRatio,
      dominantHz: analysis.dominantHz,
      zcr: null,
      envelopeCv: null,
      source: "envelope",
    };
  }

  // Tier 2 — variability.
  let metricZcr = Number(zcr);
  let metricEnvelopeCv = Number(envelopeCv);
  let source = "device";

  if (!Number.isFinite(metricZcr) || !Number.isFinite(metricEnvelopeCv)) {
    const samples = Array.isArray(rawSamples)
      ? rawSamples.map(Number).filter(Number.isFinite)
      : [];
    if (samples.length < 2) {
      // Tier 3 — nothing to go on.
      return {
        isHumanActivity: aboveThreshold,
        speechScore: null, zcr: null, envelopeCv: null,
        source: "threshold-only",
      };
    }
    const metrics = computeWaveformMetrics(samples);
    metricZcr = metrics.zcr;
    metricEnvelopeCv = metrics.envelopeCv;
    source = "waveform";
  }

  const isHumanActivity = aboveThreshold &&
    (metricZcr >= settings.zcr_variability_threshold || metricEnvelopeCv >= settings.envelope_cv_threshold);

  return {
    isHumanActivity,
    speechScore: null,
    zcr: round(metricZcr, 4),
    envelopeCv: round(metricEnvelopeCv, 4),
    source,
  };
}

export async function computeMovingAverage(nodeId, calibratedDba, windowSize) {
  const size = Math.max(1, Math.round(windowSize));
  const result = await db.query(
    `SELECT calibrated_dba
     FROM noise_readings
     WHERE node_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [nodeId, size - 1]
  );

  const window = [numeric(calibratedDba), ...result.rows.map((row) => numeric(row.calibrated_dba))];
  const total = window.reduce((sum, value) => sum + value, 0);
  return round(total / window.length);
}

// Confirms a violation only when noise stays over the threshold long enough to
// be worth interrupting someone over. Run this *after* the current reading is
// persisted so it is included in the window.
//
// Two ways to confirm, because nodes do not all report at the same rate:
//   - enough qualifying readings to cover min_activity_duration_ms at the
//     configured sample interval, or
//   - a wall-clock span between the first and last qualifying reading that is
//     itself at least min_activity_duration_ms.
// The span check is what keeps this working for nodes that post every few
// seconds rather than every sample_interval_ms.
export async function evaluateSustainedExceedance({ nodeId, settings }) {
  const windowMs = Math.max(settings.activity_window_ms, settings.min_activity_duration_ms * 2);
  const result = await db.query(
    `SELECT created_at
     FROM noise_readings
     WHERE node_id = $1
       AND created_at >= NOW() - ($2 * INTERVAL '1 millisecond')
       AND is_human_activity
       AND moving_average_dba >= $3
     ORDER BY created_at ASC`,
    [nodeId, windowMs, settings.threshold]
  );

  const rows = result.rows;
  if (rows.length < 2) {
    return { confirmed: false, action: rows.length ? "monitor" : "idle", count: rows.length, durationMs: 0 };
  }

  const first = new Date(rows[0].created_at).getTime();
  const last = new Date(rows[rows.length - 1].created_at).getTime();
  const durationMs = Math.max(0, last - first);
  const requiredSamples = Math.max(2, Math.ceil(settings.min_activity_duration_ms / settings.sample_interval_ms));
  const confirmed = durationMs >= settings.min_activity_duration_ms || rows.length >= requiredSamples;

  return {
    confirmed,
    action: confirmed ? "confirm" : "monitor",
    count: rows.length,
    durationMs,
  };
}

export async function persistNoiseReading({ nodeId, buildingId, tableName, rawAdc, calibratedDba, movingAverageDba, isHumanActivity, zcr, envelopeCv, speechScore, modulationDepth, activeFraction, medianRatio, sustainedExceedance, snoozed = false }) {
  await db.query(
    `INSERT INTO noise_readings
      (node_id, building_id, table_name, raw_adc, calibrated_dba, moving_average_dba,
       is_human_activity, zcr, envelope_cv, speech_score, modulation_depth,
       active_fraction, median_ratio, sustained_exceedance, snoozed)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [nodeId, buildingId, tableName, rawAdc, calibratedDba, movingAverageDba, isHumanActivity,
     zcr, envelopeCv, speechScore ?? null, modulationDepth ?? null,
     activeFraction ?? null, medianRatio ?? null, sustainedExceedance, snoozed]
  );
}

export async function markSustainedExceedance(nodeId) {
  await db.query(
    `UPDATE noise_readings
     SET sustained_exceedance = TRUE
     WHERE id = (SELECT id FROM noise_readings WHERE node_id = $1 ORDER BY created_at DESC LIMIT 1)`,
    [nodeId]
  );
}

// A silence longer than this ends a battery run: the unit was switched off or
// its 18650 went flat. Ten minutes, not the 60 s offline threshold, because
// ESP-NOW loss and a coordinator reconnecting can leave gaps of a minute or
// two in a unit that never lost power. A network outage longer than this is
// also recorded as a run ending, so read short runs with that in mind.
const POWER_RUN_GAP_SECONDS = Math.max(120, Number(process.env.POWER_RUN_GAP_SECONDS) || 600);

export async function updateDeviceCurrentReading(nodeId, calibratedDba, threshold) {
  // File the run that ended, if this reading is the first after a long gap.
  await db.query(
    `INSERT INTO device_power_runs (node_id, started_at, ended_at, seconds)
     SELECT node_id, power_on_at, last_seen,
            GREATEST(0, EXTRACT(EPOCH FROM last_seen - power_on_at))::int
     FROM devices
     WHERE node_id = $1 AND power_on_at IS NOT NULL AND last_seen IS NOT NULL
       AND last_seen < NOW() - ($2 * INTERVAL '1 second')
     ON CONFLICT (node_id, started_at) DO NOTHING`,
    [nodeId, POWER_RUN_GAP_SECONDS]
  );
  await db.query(
    `UPDATE devices
     SET power_on_at = CASE
           WHEN power_on_at IS NULL OR last_seen IS NULL
                OR last_seen < NOW() - ($4 * INTERVAL '1 second') THEN NOW()
           ELSE power_on_at
         END,
         last_seen = NOW(), online = TRUE,
         violation_active = COALESCE(violation_active, FALSE),
         warning_active = $2::numeric >= $3::numeric,
         led_state = CASE
           WHEN COALESCE(violation_active, FALSE) THEN led_state
           WHEN $2::numeric >= $3::numeric THEN 'warning'
           ELSE 'normal'
         END
     WHERE node_id = $1 AND NOT COALESCE(disabled, FALSE)`,
    [nodeId, calibratedDba, threshold, POWER_RUN_GAP_SECONDS]
  );
}

// How long a table may go without a confirmation before the next one counts as
// a new episode rather than the same conversation continuing. Five minutes is
// long enough to span the pauses in a conversation and the gaps left by ESP-NOW
// packet loss, and short enough that an alert left open overnight does not
// swallow the next morning.
const EPISODE_GAP_SECONDS = Math.max(
  60,
  Number(process.env.EPISODE_GAP_SECONDS) || 300
);

// One alert per episode, not one per confirmation.
//
// This used to INSERT unconditionally, guarded by a caller-side check for an
// unaddressed violation created in the last 120 seconds. That window is
// anchored to when the episode STARTED, so a conversation running longer than
// two minutes stopped matching its own alert and opened another — five rows for
// one table, all saying the same thing, none of them handled. It filled the
// alert list, made "alerts this week" count confirmations rather than
// incidents, and asked staff to acknowledge one conversation five times.
//
// While a table has an alert nobody has dealt with, the situation has not
// changed - it has continued. So the open row is extended instead:
//   dba           the loudest moment so far, which is what staff are told
//   duration_ms   measured from when the episode began
//   high_priority escalates as it goes on
//
// The strike counter deliberately does NOT advance while extending. It counts
// separate incidents, and incrementing it every few seconds would escalate
// every table within a minute of anyone speaking.
//
// An episode ends when somebody acknowledges it, so the next genuine one opens
// a fresh alert.
export async function recordConfirmedViolation({ nodeId, buildingId, tableName, dba, movingAverageDba, durationMs }) {
  const extended = await db.query(
    `UPDATE noise_violations
     SET dba = GREATEST(dba, $2::numeric),
         moving_average_dba = GREATEST(COALESCE(moving_average_dba, 0), COALESCE($3::numeric, 0)),
         duration_ms = GREATEST(
           COALESCE(duration_ms, 0),
           ROUND(EXTRACT(EPOCH FROM (NOW() - created_at)) * 1000)::bigint
         ),
         last_confirmed_at = NOW()
     WHERE id = (
       SELECT id FROM noise_violations
       WHERE node_id = $1
         AND addressed_at IS NULL
         -- Still live: confirmed within the gap that separates one episode from
         -- the next. Anchored to the last confirmation, not to created_at.
         AND COALESCE(last_confirmed_at, created_at) > NOW() - ($4 * INTERVAL '1 second')
       ORDER BY created_at DESC
       LIMIT 1
     )
     RETURNING id, high_priority`,
    [nodeId, dba, movingAverageDba, EPISODE_GAP_SECONDS]
  );

  if (extended.rows.length > 0) {
    // Keep the indicator lit and the table marked active, without touching the
    // strike count.
    await db.query(
      `UPDATE devices
       SET violation_active = TRUE, last_violation_at = NOW()
       WHERE node_id = $1`,
      [nodeId]
    );
    const row = extended.rows[0];
    return {
      id: row.id,
      violationCounter: null,
      highPriority: Boolean(row.high_priority),
      extended: true,
    };
  }

  const device = await db.query(
    `UPDATE devices
     SET violation_counter = COALESCE(violation_counter, 0) + 1,
         violation_active = TRUE,
         high_priority = COALESCE(violation_counter, 0) + 1 >= 3,
         escalation_active = COALESCE(violation_counter, 0) + 1 >= 3,
         last_violation_at = NOW(),
         led_state = CASE WHEN COALESCE(violation_counter, 0) + 1 >= 3 THEN 'escalation' ELSE 'violation' END
     WHERE node_id = $1
     RETURNING violation_counter, high_priority`,
    [nodeId]
  );
  const state = device.rows[0] || { violation_counter: 1, high_priority: false };
  const inserted = await db.query(
    `INSERT INTO noise_violations
      (node_id, building_id, table_name, dba, moving_average_dba, duration_ms, high_priority)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [nodeId, buildingId, tableName, dba, movingAverageDba, Math.round(durationMs || 0), state.high_priority]
  );
  return {
    id: inserted.rows[0]?.id ?? null,
    violationCounter: state.violation_counter,
    highPriority: state.high_priority,
    extended: false,
  };
}

export async function acknowledgeViolation({ violationId, outcome, note, acknowledgedBy }) {
  const updated = await db.query(
    `UPDATE noise_violations
     SET addressed_at = NOW(), outcome = $2, action_note = $3, acknowledged_by = $4
     WHERE id = $1 AND addressed_at IS NULL
     RETURNING id, node_id, building_id, table_name, dba, outcome`,
    [violationId, outcome, note || null, acknowledgedBy || null]
  );
  if (updated.rows.length === 0) return null;
  const row = updated.rows[0];

  // Clearing the last open alert on a table also clears its strike count —
  // otherwise every table permanently escalates after its third lifetime
  // violation.
  await db.query(
    `UPDATE devices
     SET violation_active = EXISTS (
           SELECT 1 FROM noise_violations v
           WHERE v.node_id = $1 AND v.addressed_at IS NULL
         ),
         high_priority = EXISTS (
           SELECT 1 FROM noise_violations v
           WHERE v.node_id = $1 AND v.addressed_at IS NULL AND v.high_priority
         ),
         escalation_active = EXISTS (
           SELECT 1 FROM noise_violations v
           WHERE v.node_id = $1 AND v.addressed_at IS NULL AND v.high_priority
         ),
         violation_counter = CASE
           WHEN EXISTS (
             SELECT 1 FROM noise_violations v
             WHERE v.node_id = $1 AND v.addressed_at IS NULL
           ) THEN violation_counter
           ELSE 0
         END,
         led_state = CASE
           WHEN EXISTS (
             SELECT 1 FROM noise_violations v
             WHERE v.node_id = $1 AND v.addressed_at IS NULL AND v.high_priority
           ) THEN 'escalation'
           WHEN EXISTS (
             SELECT 1 FROM noise_violations v
             WHERE v.node_id = $1 AND v.addressed_at IS NULL
           ) THEN 'violation'
           ELSE 'normal'
         END
     WHERE node_id = $1`,
    [row.node_id]
  );
  return row;
}

export async function hasRecentUnaddressedViolation(nodeId, seconds = 120) {
  const result = await db.query(
    `SELECT 1 FROM noise_violations
     WHERE node_id = $1 AND addressed_at IS NULL AND created_at > NOW() - ($2 * INTERVAL '1 second')
     LIMIT 1`,
    [nodeId, seconds]
  );
  return result.rows.length > 0;
}

export async function escalateStaleViolations(minutes) {
  const flagged = await db.query(
    `UPDATE noise_violations
     SET high_priority = TRUE
     WHERE addressed_at IS NULL AND high_priority <> TRUE
       AND created_at < NOW() - ($1 * INTERVAL '1 minute')
     RETURNING id, node_id, building_id, table_name, dba, created_at`,
    [minutes]
  );
  for (const row of flagged.rows) {
    await db.query(
      `UPDATE devices
       SET high_priority = TRUE, escalation_active = TRUE, led_state = 'escalation'
       WHERE node_id = $1`,
      [row.node_id]
    );
  }
  return flagged.rows;
}

export async function logNotification({ violationId, nodeId, buildingId, tableName, channel, recipient, subject, body, status, kind }) {
  const result = await db.query(
    `INSERT INTO notification_log
      (violation_id, node_id, building_id, table_name, channel, recipient, subject, body, status, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [violationId, nodeId, buildingId, tableName, channel, recipient, subject, body, status, kind]
  );
  return result.rows[0]?.id ?? null;
}

export async function publishViolationPacket({ nodeId, tableName, buildingId, movingAverageDba, action, highPriority }) {
  return { nodeId, tableName, buildingId, movingAverageDba, action, highPriority, publishedAt: new Date().toISOString() };
}

export async function resetEscalationForNode(nodeId) {
  await db.query(
    `UPDATE devices
     SET violation_active = FALSE, high_priority = FALSE, escalation_active = FALSE,
         warning_active = FALSE, violation_counter = 0, led_state = 'normal'
     WHERE node_id = $1`,
    [nodeId]
  );
  await db.query(
    `UPDATE noise_violations
     SET addressed_at = NOW()
     WHERE node_id = $1 AND addressed_at IS NULL`,
    [nodeId]
  );
}
