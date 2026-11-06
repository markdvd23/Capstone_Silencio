// Honest measurement of the speech classifier.
//
// The thresholds in noisePipeline.js were chosen by grid search over the whole
// labelled set, and the accuracy figure was then computed over that same set.
// That number cannot be reported as performance: it is the training error of a
// model fitted to the data it is being graded on, and it flatters itself by
// construction. On 36 samples it said 86%.
//
// What this module does instead is k-fold cross-validation. The samples are cut
// into k folds; for each fold the thresholds are refitted on the OTHER folds and
// then used to predict this one. Every sample ends up predicted exactly once, by
// a set of thresholds that never saw it. On a set this small that uses the data
// far better than a single train/test split, which would leave a test set of
// seven and a result dominated by which seven.
//
// The split is seeded and stratified, so the number is reproducible and no class
// can vanish from a fold.

const DEFAULT_FOLDS = 5;
const DEFAULT_SEED = 20260831;

// Deterministic PRNG. Math.random would give a different answer on every run,
// which is useless for a figure that goes in a paper.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, rand) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Stratified folds: each class is dealt round-robin across the folds, so a fold
// cannot end up with no speech in it (which would make recall undefined there).
export function stratifiedFolds(samples, k = DEFAULT_FOLDS, seed = DEFAULT_SEED) {
  const rand = mulberry32(seed);
  const folds = Array.from({ length: k }, () => []);
  const byClass = new Map();
  for (const s of samples) {
    const key = s.isSpeech ? "speech" : "other";
    if (!byClass.has(key)) byClass.set(key, []);
    byClass.get(key).push(s);
  }
  for (const group of byClass.values()) {
    shuffled(group, rand).forEach((s, i) => folds[i % k].push(s));
  }
  return folds;
}

// The four gates, exactly as noisePipeline.js applies them.
export function predict(sample, t) {
  return (
    sample.modulationDepth >= t.mod &&
    sample.activeFraction >= t.active &&
    sample.medianRatio >= t.median &&
    sample.bandRatio >= t.band
  );
}

export function confusion(samples, t) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const s of samples) {
    const p = predict(s, t);
    if (s.isSpeech && p) tp++;
    else if (s.isSpeech && !p) fn++;
    else if (!s.isSpeech && p) fp++;
    else tn++;
  }
  return { tp, fp, tn, fn };
}

export function metrics({ tp, fp, tn, fn }) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall > 0
    ? (2 * precision * recall) / (precision + recall)
    : 0;
  const total = tp + fp + tn + fn;
  return {
    precision, recall, f1,
    accuracy: total > 0 ? (tp + tn) / total : null,
    tp, fp, tn, fn,
  };
}

// Candidate values, coarse enough to stay honest. A finer grid on 36 samples
// would only find noise and dress it up as precision.
const GRID = {
  mod:    [0.60, 0.70, 0.80, 0.90, 1.00, 1.10, 1.16, 1.20, 1.30, 1.40, 1.50],
  active: [0.10, 0.20, 0.25, 0.30, 0.40, 0.50, 0.60],
  median: [0.02, 0.05, 0.10, 0.15, 0.20, 0.30],
  band:   [0.05, 0.075, 0.10, 0.15, 0.20, 0.30],
};

// Fit by maximising F1, but never at the cost of dropping below the required
// precision. A library system that accuses quiet tables gets switched off, so
// precision is a constraint rather than something to trade freely.
//
// The floor relaxes if it cannot be met. On bench data every fold could reach
// 100% precision; on real library recordings none could, and this returned null
// for four folds out of five. crossValidate then skipped those folds, so the
// reported figure came from the single fold that happened to fit — a number
// computed from a fifth of the data and presented as though it came from all of
// it. Silently dropping the hard cases is the worst possible bias in an
// evaluation. Better to report what the data actually supports and say which
// precision floor was reachable.
const PRECISION_FLOORS = [1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.6, 0.5];

export function fitThresholds(trainSamples, { minPrecision = 1.0 } = {}) {
  const floors = PRECISION_FLOORS.filter((f) => f <= minPrecision + 1e-9);
  for (const floor of floors) {
    let best = null;
    for (const mod of GRID.mod) {
      for (const active of GRID.active) {
        for (const median of GRID.median) {
          for (const band of GRID.band) {
            const t = { mod, active, median, band };
            const m = metrics(confusion(trainSamples, t));
            if (m.tp === 0) continue;                       // catches nothing
            if (m.precision !== null && m.precision < floor) continue;
            // Ties broken toward higher thresholds: stricter gates are the safer
            // guess on data this thin.
            if (!best || m.f1 > best.m.f1 + 1e-9 ||
                (Math.abs(m.f1 - best.m.f1) < 1e-9 && mod > best.t.mod)) {
              best = { t, m };
            }
          }
        }
      }
    }
    if (best) return { ...best, floorUsed: floor, relaxed: floor < minPrecision - 1e-9 };
  }
  return null;
}

// The headline result. Predictions are collected across folds, each made by
// thresholds fitted without that sample, then scored together.
export function crossValidate(samples, {
  folds = DEFAULT_FOLDS,
  seed = DEFAULT_SEED,
  minPrecision = 1.0,
} = {}) {
  if (samples.length < folds * 2) {
    return {
      ok: false,
      reason: `Need at least ${folds * 2} samples for ${folds}-fold cross-validation; have ${samples.length}.`,
      samples: samples.length,
    };
  }

  const parts = stratifiedFolds(samples, folds, seed);
  const perFold = [];
  const pooled = { tp: 0, fp: 0, tn: 0, fn: 0 };

  for (let i = 0; i < folds; i++) {
    const test = parts[i];
    const train = parts.filter((_, j) => j !== i).flat();
    if (!test.length || !train.length) continue;

    const fit = fitThresholds(train, { minPrecision });
    if (!fit) {
      perFold.push({ fold: i + 1, skipped: "no threshold set caught anything on this fold's training data" });
      continue;
    }
    const c = confusion(test, fit.t);
    pooled.tp += c.tp; pooled.fp += c.fp; pooled.tn += c.tn; pooled.fn += c.fn;
    perFold.push({
      fold: i + 1,
      trainedOn: train.length,
      testedOn: test.length,
      thresholds: fit.t,
      floorUsed: fit.floorUsed,
      relaxed: fit.relaxed,
      result: metrics(c),
    });
  }

  return { ok: true, folds, seed, samples: samples.length, perFold, pooled: metrics(pooled) };
}

// What the thresholds currently running in production score on this data.
// Reported separately and labelled, because those thresholds were fitted on
// (at least some of) these same samples — it is a training figure, not a
// held-out one, and the two must not be presented as comparable.
export function scoreFixedThresholds(samples, t) {
  return metrics(confusion(samples, t));
}

// How precision and recall trade against each other, so the operating point is
// a decision someone made rather than a default nobody questioned.
export function tradeoffCurve(samples, { minPrecisions = [1.0, 0.95, 0.90, 0.85, 0.80] } = {}) {
  return minPrecisions.map((p) => {
    const fit = fitThresholds(samples, { minPrecision: p });
    return fit
      ? { minPrecision: p, thresholds: fit.t, onTrainingData: fit.m }
      : { minPrecision: p, thresholds: null, onTrainingData: null };
  });
}

// Whether the result means anything yet. Small-sample percentages are wildly
// unstable, so this reports the interval rather than letting a bare number
// imply a confidence the data does not support.
export function wilsonInterval(successes, total, z = 1.96) {
  if (!total) return null;
  const p = successes / total;
  const d = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return { low: Math.max(0, (centre - spread) / d), high: Math.min(1, (centre + spread) / d) };
}
