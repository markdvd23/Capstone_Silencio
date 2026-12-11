import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { db } from "./db.js";
import {
  hashPassword,
  verifyPassword,
  signToken,
  createMfaSecret,
  buildOtpAuthUrl,
  verifyMfaCode,
  buildQrDataUrl,
} from "./auth.js";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import { createHash, timingSafeEqual } from "node:crypto";
import { getDashboardData, listBuildings } from "./dashboardData.js";
import { startMdnsResponder } from "./mdns.js";
import {
  crossValidate,
  scoreFixedThresholds,
  tradeoffCurve,
  wilsonInterval,
} from "./evaluation.js";
import {
  calibrateAdcReading,
  classifyAcousticActivity,
  computeMovingAverage,
  evaluateSustainedExceedance,
  persistNoiseReading,
  markSustainedExceedance,
  recordConfirmedViolation,
  publishViolationPacket,
  resetEscalationForNode,
  acknowledgeViolation,
  VIOLATION_OUTCOMES,
  isValidOutcome,
  escalateStaleViolations,
  logNotification,
  loadNoiseSettings,
  getSensorCalibration,
  updateDeviceCurrentReading,
  recomputeBaselines,
  loadRoomFloor,
  resolveThreshold,
  analyseEnvelope,
  SPEECH_THRESHOLDS,
} from "./noisePipeline.js";


dotenv.config();
const app = express();

// Behind a cloud proxy (Railway, Render) every request arrives from the
// proxy's address. Without this, req.ip is the same for every visitor and the
// login limit below (8 per 15 min) is shared by everyone - one panel demo could
// lock all users out. Trusting one hop reads the real client from
// X-Forwarded-For. Only in the cloud: on the laptop there is no proxy, and
// trusting the header there would let anyone on the network fake it to dodge
// the limit. On automatically on Railway; TRUST_PROXY=1 turns it on elsewhere.
if (process.env.TRUST_PROXY || process.env.RAILWAY_ENVIRONMENT_NAME) {
  app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
}

// Comma-separated list of dashboard addresses allowed to call this API, e.g.
// "https://silencio.vercel.app". Unset = allow any origin (local development).
// Devices are unaffected: CORS only applies to browsers.
const CORS_ORIGINS = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);
// In production an unset CORS_ORIGINS would silently let any website call the
// API from a signed-in librarian's browser. Refuse to start instead, so a
// missing variable shows up as a failed deploy rather than an open API.
if (!CORS_ORIGINS.length && (process.env.NODE_ENV === "production" || process.env.RAILWAY_ENVIRONMENT_NAME)) {
  console.error(
    "FATAL: CORS_ORIGINS is not set. In production it must list the dashboard address(es), " +
    "comma-separated, e.g. CORS_ORIGINS=https://capstone-silencio.vercel.app. Refusing to start."
  );
  process.exit(1);
}
app.use(cors(CORS_ORIGINS.length ? { origin: CORS_ORIGINS } : undefined));
// Request bodies are small forms and device batches; cap them so one request
// cannot make the server buffer megabytes.
app.use(express.json({ limit: "200kb" }));
app.disable("x-powered-by");

// Production: never send internal error text to the browser. 58 routes reply
// `error: e.message` on failure, which for a 500 can be a SQL error naming
// tables and columns. In the cloud, 5xx bodies get a generic message and the
// real one goes to the server log only; 4xx messages ("Invalid email address",
// "Forbidden") are meant for the user and pass through unchanged. So does 503:
// it is only ever sent on purpose with a written message ("email is not set up"),
// while crashes reply 500.
const IS_PRODUCTION = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT_NAME);
if (IS_PRODUCTION) {
  app.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && res.statusCode !== 503 && body && typeof body === "object" && "error" in body) {
        console.error(`[${res.statusCode}] ${req.method} ${req.path}: ${body.error}`);
        body = { ...body, error: "Something went wrong on the server. Please try again." };
      }
      return json(body);
    };
    next();
  });
}

// Rate limits for every /api route (rules in authRateLimitRules below; the
// function is hoisted and the maps are only touched once requests arrive).
app.use((req, res, next) => (req.path.startsWith("/api/") ? enforceRateLimit(req, res, next) : next()));

// Origins the CSP lets a page served from here talk to. Built from the same
// settings so it never pins localhost in the cloud.
const CSP_CONNECT_SRC = ["'self'", ...CORS_ORIGINS, process.env.PUBLIC_API_URL || "http://localhost:4000"]
  .map((s) => s.replace(/\/+$/, ""))
  .join(" ");

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self'; connect-src ${CSP_CONNECT_SRC}; img-src 'self' data:; style-src 'self' 'unsafe-inline';`);
  next();
});

const authRateLimit = new Map();
// Every endpoint that checks a password, a code or a token gets a tight
// per-visitor limit, so none of them can be used to guess. Keyed by method and
// path: GET /api/me is polled by the dashboard, PATCH /api/me checks a password.
const FIFTEEN_MIN = 15 * 60 * 1000;
const authRateLimitRules = {
  "POST /api/signup": { maxRequests: 8, windowMs: FIFTEEN_MIN },
  "POST /api/login": { maxRequests: 8, windowMs: FIFTEEN_MIN },
  "POST /api/password-reset/request": { maxRequests: 5, windowMs: FIFTEEN_MIN },
  "POST /api/password-reset/confirm": { maxRequests: 10, windowMs: FIFTEEN_MIN },
  "POST /api/mfa/enable": { maxRequests: 10, windowMs: FIFTEEN_MIN },
  "POST /api/mfa/disable": { maxRequests: 10, windowMs: FIFTEEN_MIN },
  "PATCH /api/me": { maxRequests: 10, windowMs: FIFTEEN_MIN },
  // Everything else: generous enough for a dashboard polling every 2 s on
  // several endpoints (~150/min), low enough to stop a flood from one visitor.
  "*": { maxRequests: 900, windowMs: 60 * 1000 },
};
// Expired counters are dropped every minute so the maps cannot grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of authRateLimit) if (now > v.expires) authRateLimit.delete(k);
  for (const [k, v] of passwordResetRateLimit) if (now > v.expires) passwordResetRateLimit.delete(k);
}, 60 * 1000).unref();
const passwordResetRateLimit = new Map();
const passwordResetLimitRule = { maxRequests: 20, windowMs: 15 * 60 * 1000 };

function rateLimitKey(ip, key) {
  return `${ip}:${key}`;
}
function resetRateLimitKey(email) {
  return String(email).trim().toLowerCase();
}
function enforceRateLimit(req, res, next) {
  const route = `${req.method} ${req.path}`;
  const specific = authRateLimitRules[route];
  const rule = specific || authRateLimitRules["*"];
  // Devices authenticate with the ingest key and post on a fixed schedule;
  // they are not visitors and must never be throttled into dropping readings.
  if (!specific && req.path.startsWith("/api/noise/readings")) return next();

  const ip = req.ip || req.socket?.remoteAddress || "anonymous";
  const key = rateLimitKey(ip, specific ? route : "*");
  const entry = authRateLimit.get(key) || { count: 0, expires: Date.now() + rule.windowMs };

  if (Date.now() > entry.expires) {
    entry.count = 0;
    entry.expires = Date.now() + rule.windowMs;
  }

  entry.count += 1;
  authRateLimit.set(key, entry);

  if (entry.count > rule.maxRequests) {
    const retryAfter = Math.max(1, Math.ceil((entry.expires - Date.now()) / 1000));
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({ ok: false, error: "Too many requests. Please try again later." });
  }

  next();
}

function enforcePasswordResetRateLimit(email, res) {
  const key = resetRateLimitKey(email);
  const entry = passwordResetRateLimit.get(key) || { count: 0, expires: Date.now() + passwordResetLimitRule.windowMs };

  if (Date.now() > entry.expires) {
    entry.count = 0;
    entry.expires = Date.now() + passwordResetLimitRule.windowMs;
  }

  entry.count += 1;
  passwordResetRateLimit.set(key, entry);

  if (entry.count > passwordResetLimitRule.maxRequests) {
    const retryAfter = Math.max(1, Math.ceil((entry.expires - Date.now()) / 1000));
    res.setHeader("Retry-After", String(retryAfter));
    res.status(429).json({ ok: false, error: "Too many password reset requests. Please wait a few minutes." });
    return true;
  }

  return false;
}

const MFA_CHALLENGE_SECRET = process.env.JWT_SECRET;

// Shared secret the table units send with every reading. Optional so a bench
// setup keeps working out of the box, but once INGEST_API_KEY is set nobody on
// the network can inject readings for an arbitrary node_id.
const INGEST_API_KEY = (process.env.INGEST_API_KEY || "").trim();

function requireIngestKey(req, res, next) {
  if (!INGEST_API_KEY) return next();
  const presented = String(req.get("x-api-key") || "").trim();
  // Constant-time compare of equal-length digests, so timing reveals nothing
  // about how much of a guessed key was right.
  const digest = (s) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(digest(presented), digest(INGEST_API_KEY))) {
    return res.status(401).json({ ok: false, error: "Invalid or missing device API key" });
  }
  next();
}

async function recordLoginAttempt({ user_email, user_id = null, success, mfa_required = false, req }) {
  await db.query(
    `INSERT INTO login_attempts (user_email, user_id, success, ip_address, user_agent, mfa_required)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user_email, user_id, success, req.ip || null, req.get("user-agent") || null, mfa_required]
  );
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// One password rule for every place a password is set (sign-up, profile,
// reset, admin-created accounts) - they had drifted to three different rules.
function STRONG_PASSWORD(pw) {
  return typeof pw === "string" && pw.length >= 10 && pw.length <= 200 &&
    /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw);
}
const PASSWORD_RULE_MESSAGE = "Password must be at least 10 characters and include upper-case, lower-case, number, and special character";

// Fingerprint of the stored hash. Put in the reset token and checked on use,
// it makes the link single-use: once the password changes, the fingerprint no
// longer matches and every earlier link for that account dies with it.
function passwordFingerprint(hash) {
  return createHash("sha256").update(String(hash)).digest("base64url").slice(0, 16);
}

function createPasswordResetToken(user) {
  return signToken(user, { purpose: "password_reset", pwv: passwordFingerprint(user.password_hash) }, { expiresIn: "30m" });
}

function verifyPasswordResetToken(token) {
  const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  if (claims.purpose !== "password_reset") {
    throw new Error("Invalid password reset token");
  }
  return claims;
}

function isPlaceholderValue(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.includes("example.com") || trimmed.includes("your-smtp") || trimmed.includes("your-password") || trimmed.includes("change-me");
}

const smtpOptions = {
  host: process.env.EMAIL_SMTP_HOST,
  port: process.env.EMAIL_SMTP_PORT ? Number(process.env.EMAIL_SMTP_PORT) : undefined,
  secure: process.env.EMAIL_SMTP_SECURE !== "false",
  auth: {
    user: process.env.EMAIL_SMTP_USER,
    pass: process.env.EMAIL_SMTP_PASS,
  },
};
const smtpConfigured = Boolean(
  smtpOptions.host &&
  smtpOptions.port &&
  smtpOptions.auth.user &&
  smtpOptions.auth.pass &&
  !isPlaceholderValue(smtpOptions.host) &&
  !isPlaceholderValue(smtpOptions.auth.user) &&
  !isPlaceholderValue(smtpOptions.auth.pass)
);
const emailTransporter = smtpConfigured ? nodemailer.createTransport(smtpOptions) : null;

async function sendPasswordResetEmail({ email, name, token, frontendUrl }) {
  const resolvedFrontendUrl = frontendUrl || process.env.FRONTEND_URL || "http://localhost:5173";
  const resetUrl = `${resolvedFrontendUrl.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(token)}`;

  if (!smtpConfigured || !emailTransporter) {
    // The link itself is a live credential, and logs are read by more people
    // and kept longer than a reset should live - so it is never written here.
    // On the laptop the reset page shows it to the local browser instead.
    console.warn("Password reset requested but email (SMTP) is not configured - no email sent.");
    return { fallback: true, resetUrl };
  }

  try {
    const info = await emailTransporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER,
      to: email,
      subject: "Silencio password reset request",
      text: `Hi ${name || "library user"},\n\n` +
            `You requested a password reset for your Silencio account. Click the link below to set a new password:\n\n` +
            `${resetUrl}\n\n` +
            `This link expires in 30 minutes. If you did not request this, ignore this email.`,
      // The name is user-supplied (sign-up form): escape it, or a name such as
      // `<a href=...>` becomes a live link inside an official Silencio email.
      html: `<p>Hi ${escapeHtml(name || "library user")},</p>
             <p>You requested a password reset for your Silencio account. Click the link below to set a new password:</p>
             <p><a href="${resetUrl}">Reset password</a></p>
             <p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>`,
    });
    return info;
  } catch (error) {
    console.warn("Password reset email delivery failed, using fallback link.", error.message);
    return { fallback: true, resetUrl, error: error.message };
  }
}

// ============ VIOLATION NOTIFICATION ENGINE ============

const ESCALATION_AFTER_MINUTES = 5;

// How long a confirmed alert on one table counts as the same noise episode.
// Readings inside this window keep the LED lit without opening a new alert.

// A zone coordinator handles at most four tables by design; the cap is a little
// higher so a busy zone is not silently truncated.
const MAX_BATCH_READINGS = 8;

async function notifyViolation({ violation, kind }) {
  let zone = "Unknown zone";
  try {
    const deviceRow = await db.query(`SELECT zone FROM devices WHERE node_id = $1`, [violation.node_id]);
    zone = deviceRow.rows[0]?.zone || zone;
  } catch { /* non-fatal */ }

  const title = kind === "escalation"
    ? `ESCALATION · Table ${violation.table_name} still unaddressed`
    : `Noise violation · Table ${violation.table_name}`;
  const bodyText =
    `Table ${violation.table_name} (${zone}, ${violation.building_id}) reached ${Number(violation.dba).toFixed(1)} dBA.\n` +
    (kind === "escalation"
      ? "No one has handled this alert yet — please respond immediately."
      : "Please have staff respond to this area.");

  await logNotification({
    violationId: violation.id ?? null,
    nodeId: violation.node_id,
    buildingId: violation.building_id,
    tableName: violation.table_name,
    channel: "in_app",
    recipient: null,
    subject: title,
    body: bodyText,
    status: "logged",
    kind,
  });

  if (!smtpConfigured || !emailTransporter) {
    return { notified: false, reason: "smtp-not-configured" };
  }

  // Admins oversee everything; staff only hear about their own building.
  // Paging B9's librarian about a noisy table in B1 trains them to ignore it.
  const recipients = await db.query(
    `SELECT email FROM users
     WHERE is_active = TRUE
       AND (role = 'Library Admin' OR building_id = $1)
     ORDER BY CASE WHEN role = 'Library Admin' THEN 0 ELSE 1 END`,
    [violation.building_id]
  );
  const to = recipients.rows.map((r) => r.email).filter(Boolean).join(",");
  if (!to) return { notified: false, reason: "no-recipients" };

  try {
    await emailTransporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER,
      to,
      subject: `[Silencio] ${title}`,
      text: `${bodyText}\n\nOpen the Silencio dashboard to handle this alert.`,
    });
    await logNotification({
      violationId: violation.id ?? null,
      nodeId: violation.node_id,
      buildingId: violation.building_id,
      tableName: violation.table_name,
      channel: "email",
      recipient: to,
      subject: title,
      body: bodyText,
      status: "sent",
      kind,
    });
    return { notified: true };
  } catch (error) {
    console.warn("Violation email delivery failed:", error.message);
    await logNotification({
      violationId: violation.id ?? null,
      nodeId: violation.node_id,
      buildingId: violation.building_id,
      tableName: violation.table_name,
      channel: "email",
      recipient: to,
      subject: title,
      body: bodyText,
      status: "failed",
      kind,
    });
    return { notified: false, error: error.message };
  }
}

function startEscalationSweep() {
  const sweep = async () => {
    try {
      const escalated = await escalateStaleViolations(ESCALATION_AFTER_MINUTES);
      for (const violation of escalated) {
        console.info(`Escalating unaddressed violation #${violation.id} (table ${violation.table_name})`);
        await notifyViolation({ violation, kind: "escalation" });
      }
    } catch (error) {
      console.warn("Escalation sweep failed:", error.message);
    }
  };
  sweep();
  setInterval(sweep, 60 * 1000);
  console.log(`Escalation engine active: alerts escalate to high priority after ${ESCALATION_AFTER_MINUTES} min unhandled`);
}

// True only for a request from this machine's own loopback socket. In the
// cloud the platform proxy's address is never loopback from the app's point of
// view, and with trust proxy on req.ip is the real visitor; X-Forwarded-For is
// ignored locally (trust proxy off), so the check cannot be spoofed by header.
function isLoopbackRequest(req) {
  if (process.env.RAILWAY_ENVIRONMENT_NAME) return false;
  const ip = String(req.socket?.remoteAddress || "");
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

// Records a security-relevant event for an admin to review. Deliberately never
// throws and never awaited by the caller: a failure to write the audit trail
// must not turn into a failed request for the user, and must not change the
// response an attacker sees — a probe that errors differently is a probe that
// has learned something.
function logSecurityEvent(req, alertType, details = {}, severity = "medium") {
  const titles = {
    signup_role_escalation_attempt: "Sign-up attempted to claim a privileged role",
    signup_admin_requested: "New sign-up asked for Library Admin access (awaiting approval)",
  };
  db.query(
    `INSERT INTO security_alerts (alert_type, severity, title, details, user_email, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      "anomaly",
      severity,
      titles[alertType] || alertType,
      JSON.stringify({ event: alertType, ...details }),
      details.email || null,
      req?.ip || null,
    ]
  ).catch((e) => console.warn(`Security event not recorded (${alertType}):`, e.message));
}

async function maybeCreateAnomalyAlert({ user_email, req }) {
  const recentFails = await db.query(
    `SELECT COUNT(*)::int AS fail_count
     FROM login_attempts
     WHERE user_email = $1
       AND success = FALSE
       AND created_at >= NOW() - INTERVAL '15 minutes'`,
    [user_email]
  );
  if ((recentFails.rows[0]?.fail_count || 0) >= 3) {
    const recentAlert = await db.query(
      `SELECT id
       FROM security_alerts
       WHERE user_email = $1
         AND alert_type = 'anomaly'
         AND created_at >= NOW() - INTERVAL '15 minutes'
         AND resolved_at IS NULL
       LIMIT 1`,
      [user_email]
    );
    if (recentAlert.rows.length > 0) return;
    await db.query(
      `INSERT INTO security_alerts (alert_type, severity, title, details, user_email, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`
      ,
      [
        "anomaly",
        "high",
        "Repeated failed sign-in attempts",
        `At least 3 failed login attempts were detected for ${user_email} in 15 minutes.`,
        user_email,
        req.ip || null,
      ]
    );
  }
}

async function recordAdminAction(actor, action, details) {
  await db.query(
    `INSERT INTO settings_audit (actor, action, details)
     VALUES ($1, $2, $3)`,
    [actor, action, details]
  );
}

async function ensureSettingsSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS settings (
      id BIGSERIAL PRIMARY KEY,
      threshold INTEGER NOT NULL DEFAULT 43,
      sensitivity INTEGER NOT NULL DEFAULT 600,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS settings_audit (
      id BIGSERIAL PRIMARY KEY,
      actor VARCHAR(120) NOT NULL,
      action VARCHAR(240) NOT NULL,
      details TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS floor_positions (
      id BIGSERIAL PRIMARY KEY,
      building_id VARCHAR(20) NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
      node_id VARCHAR(50) NOT NULL,
      table_name VARCHAR(50) NOT NULL,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      UNIQUE (building_id, node_id)
    )
  `);

  await db.query(`
    INSERT INTO settings (threshold, sensitivity)
    SELECT 43, 600
    WHERE NOT EXISTS (SELECT 1 FROM settings)
  `);

  await db.query(`
    INSERT INTO settings_audit (actor, action, details)
    SELECT 'System', 'Seed settings', 'Default threshold and sensitivity initialized.'
    WHERE NOT EXISTS (SELECT 1 FROM settings_audit)
  `);
}

async function ensureNoisePipelineSchema() {
  await db.query(`ALTER TABLE floor_positions ADD COLUMN IF NOT EXISTS node_id VARCHAR(50)`);
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ`);
  // Set when a self sign-up asked for Library Admin. The account is created as
  // Staff and stays Staff until an existing admin approves it on the Users page.
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_requested BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS recovery_threshold INTEGER NOT NULL DEFAULT 48`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS ma_window_size INTEGER NOT NULL DEFAULT 5`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS sample_interval_ms INTEGER NOT NULL DEFAULT 200`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS min_activity_duration_ms INTEGER NOT NULL DEFAULT 1500`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS max_activity_duration_ms INTEGER NOT NULL DEFAULT 3000`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS human_gap_ms INTEGER NOT NULL DEFAULT 500`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS zcr_variability_threshold NUMERIC NOT NULL DEFAULT 0.15`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS envelope_cv_threshold NUMERIC NOT NULL DEFAULT 0.25`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS activity_window_ms INTEGER NOT NULL DEFAULT 2000`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS speech_score_threshold NUMERIC NOT NULL DEFAULT 0.65`);
  await db.query(`ALTER TABLE noise_readings ADD COLUMN IF NOT EXISTS speech_score NUMERIC`);
  await db.query(`ALTER TABLE noise_readings ADD COLUMN IF NOT EXISTS modulation_depth NUMERIC`);
  await db.query(`ALTER TABLE noise_readings ADD COLUMN IF NOT EXISTS active_fraction NUMERIC`);
  await db.query(`ALTER TABLE noise_readings ADD COLUMN IF NOT EXISTS median_ratio NUMERIC`);

  // Zone coordinators. Modelled explicitly because one coordinator failing
  // takes every table in its zone offline at once — without this the dashboard
  // would report four dead sensors instead of one dead gateway.
  await db.query(`
    CREATE TABLE IF NOT EXISTS coordinators (
      coordinator_id VARCHAR(50) PRIMARY KEY,
      building_id VARCHAR(20),
      zone VARCHAR(120),
      online BOOLEAN NOT NULL DEFAULT TRUE,
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS coordinator_id VARCHAR(50)`);
  // Reported by the coordinator with each batch, so a cased unit's link
  // quality and build show on the dashboard without a serial cable.
  await db.query(`ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS wifi_rssi INTEGER`);
  await db.query(`ALTER TABLE coordinators ADD COLUMN IF NOT EXISTS firmware VARCHAR(40)`);
  await db.query(`CREATE INDEX IF NOT EXISTS devices_coordinator_idx ON devices(coordinator_id)`);

  // Ground truth. A node records a second of sound and the person holding it
  // says what it was. Thresholds fitted on six desk recordings are guesswork;
  // this is how they become defensible.
  await db.query(`
    CREATE TABLE IF NOT EXISTS training_samples (
      id BIGSERIAL PRIMARY KEY,
      node_id VARCHAR(50) NOT NULL,
      label VARCHAR(40) NOT NULL,
      envelope JSONB NOT NULL,
      band_ratio NUMERIC,
      modulation_depth NUMERIC,
      active_fraction NUMERIC,
      median_ratio NUMERIC,
      dominant_hz INTEGER,
      predicted BOOLEAN,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`CREATE INDEX IF NOT EXISTS training_samples_label_idx ON training_samples(label, created_at DESC)`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS adaptive_baseline_enabled BOOLEAN NOT NULL DEFAULT TRUE`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS adaptive_baseline_k NUMERIC NOT NULL DEFAULT 3`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS baseline_min_samples INTEGER NOT NULL DEFAULT 200`);
  await db.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS baseline_window_days INTEGER NOT NULL DEFAULT 14`);

  // One learned profile per node per hour of the day.
  await db.query(`
    CREATE TABLE IF NOT EXISTS noise_baselines (
      node_id VARCHAR(50) NOT NULL,
      hour_of_day INTEGER NOT NULL CHECK (hour_of_day >= 0 AND hour_of_day <= 23),
      sample_count INTEGER NOT NULL DEFAULT 0,
      median_dba NUMERIC,
      iqr_dba NUMERIC,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (node_id, hour_of_day)
    )
  `);

  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS violation_active BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS high_priority BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS violation_counter INTEGER NOT NULL DEFAULT 0`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS escalation_active BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS warning_active BOOLEAN NOT NULL DEFAULT FALSE`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS led_state VARCHAR(20) NOT NULL DEFAULT 'normal'`);

  // "Never reported" has to be representable. While last_seen was NOT NULL
  // DEFAULT NOW(), registering a device stamped it as just-heard-from, so a
  // sensor that had never been powered on looked identical to one that went
  // quiet a second ago — and the dashboard showed a fresh timestamp for
  // hardware still in its box.
  await db.query(`ALTER TABLE devices ALTER COLUMN last_seen DROP NOT NULL`);
  await db.query(`ALTER TABLE devices ALTER COLUMN last_seen DROP DEFAULT`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_violation_at TIMESTAMPTZ`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT FALSE`);

  // Battery run time. A table unit cannot measure its own 18650 (its only ADC
  // is the microphone's), but the server sees exactly when it starts and stops
  // reporting. power_on_at marks the start of the current unbroken run; when a
  // unit comes back after a long silence, the run that just ended is filed in
  // device_power_runs. That is the measured run time the manuscript needs.
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS power_on_at TIMESTAMPTZ`);
  // Measured battery voltage, from table units with an ADS1115 (11 Dec 2026).
  // `battery` (%) is then derived from it; without a reading it stays as set.
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS battery_mv INTEGER`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS battery_at TIMESTAMPTZ`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS device_power_runs (
      id SERIAL PRIMARY KEY,
      node_id VARCHAR(50) NOT NULL,
      started_at TIMESTAMPTZ NOT NULL,
      ended_at TIMESTAMPTZ NOT NULL,
      seconds INTEGER NOT NULL,
      UNIQUE (node_id, started_at)
    )
  `);

  // Staff-set temporary silence for a known event. Distinct from `disabled`,
  // which is an admin taking a unit out of service indefinitely.
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS snoozed_until TIMESTAMPTZ`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS snooze_reason TEXT`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS snoozed_by TEXT`);

  // Readings taken during a snooze are kept for continuity but flagged, so a
  // known-loud event never teaches the baseline that loud is normal here.
  await db.query(`ALTER TABLE noise_readings ADD COLUMN IF NOT EXISTS snoozed BOOLEAN NOT NULL DEFAULT FALSE`);

  // A library is not one flat space. Buildings were seeded as three fixed rows
  // with no way to add or edit them, and a table's location was a free-text
  // "zone" that nothing validated — so "Silent Study" and "Silent study" were
  // different places as far as the database was concerned.
  await db.query(`
    CREATE TABLE IF NOT EXISTS floors (
      id BIGSERIAL PRIMARY KEY,
      building_id VARCHAR(20) NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      level INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (building_id, name)
    )
  `);
  await db.query(`CREATE INDEX IF NOT EXISTS floors_building_idx ON floors (building_id, level)`);

  // Which floor a table sits on. Nullable: existing devices predate floors, and
  // a device with no floor assigned is still a working device.
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS floor_id BIGINT REFERENCES floors(id) ON DELETE SET NULL`);

  // Who registered this device, and when. The admin action log recorded it, but
  // the row itself did not — so answering "who put this here" meant searching a
  // text log rather than reading the record.
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS created_by VARCHAR(255)`);
  await db.query(`ALTER TABLE devices ADD COLUMN IF NOT EXISTS notes TEXT`);

  // Saving a table's position on the floor map upserts ON CONFLICT
  // (building_id, node_id), but the only unique constraint was on
  // (building_id, table_name). Postgres rejects an ON CONFLICT that names no
  // matching constraint, so every save returned 500 and the table stayed empty
  // — the map appeared to work only because the page keeps positions in
  // localStorage and retries in the background, so each browser saw its own
  // layout and nothing was ever shared.
  //
  // node_id is the right key: a table can be renamed, but the unit installed
  // under it is the thing whose position is being recorded. NULLs never
  // conflict in Postgres, so this stays safe for legacy rows without one.
  await db.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'floor_positions'::regclass
          AND conname = 'floor_positions_building_node_key'
      ) THEN
        ALTER TABLE floor_positions
          ADD CONSTRAINT floor_positions_building_node_key UNIQUE (building_id, node_id);
      END IF;
    END $$;
  `);

  // Noise the sensors never saw: a complaint at the desk, a loud group at a
  // table with no node. Without this the record only contains what hardware
  // happened to cover.
  await db.query(`
    CREATE TABLE IF NOT EXISTS manual_incidents (
      id BIGSERIAL PRIMARY KEY,
      building_id VARCHAR(20) NOT NULL,
      node_id VARCHAR(50),
      location VARCHAR(120) NOT NULL,
      source VARCHAR(40) NOT NULL DEFAULT 'staff_observation',
      severity VARCHAR(20) NOT NULL DEFAULT 'medium',
      outcome VARCHAR(40),
      description TEXT NOT NULL,
      reported_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`CREATE INDEX IF NOT EXISTS manual_incidents_building_idx ON manual_incidents(building_id, created_at DESC)`);
  await db.query(`ALTER TABLE noise_violations ADD COLUMN IF NOT EXISTS action_note TEXT`);
  await db.query(`ALTER TABLE noise_violations ADD COLUMN IF NOT EXISTS acknowledged_by TEXT`);
  await db.query(`ALTER TABLE noise_violations ADD COLUMN IF NOT EXISTS outcome VARCHAR(40)`);
  // When this alert was last confirmed still happening. An episode is extended
  // while it is live and closed by acknowledgement, so "live" needs an anchor
  // to the last confirmation rather than to when it began — otherwise an alert
  // left open overnight would absorb the next morning's conversation and report
  // a twenty-hour episode.
  await db.query(`ALTER TABLE noise_violations ADD COLUMN IF NOT EXISTS last_confirmed_at TIMESTAMPTZ`);
  await db.query(`CREATE INDEX IF NOT EXISTS noise_violations_outcome_idx ON noise_violations(building_id, outcome)`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS notification_log (
      id SERIAL PRIMARY KEY,
      violation_id INTEGER,
      node_id TEXT,
      building_id TEXT,
      table_name TEXT,
      channel TEXT NOT NULL DEFAULT 'in_app',
      recipient TEXT,
      subject TEXT,
      body TEXT,
      status TEXT NOT NULL DEFAULT 'logged',
      kind TEXT NOT NULL DEFAULT 'violation_alert',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS noise_sensor_calibrations (
      id BIGSERIAL PRIMARY KEY,
      node_id VARCHAR(50) NOT NULL UNIQUE,
      building_id VARCHAR(20),
      table_name VARCHAR(50),
      gain NUMERIC NOT NULL DEFAULT 1,
      calibration_offset NUMERIC NOT NULL DEFAULT 40,
      min_dba INTEGER NOT NULL DEFAULT 30,
      max_dba INTEGER NOT NULL DEFAULT 110,
      formula TEXT NOT NULL DEFAULT 'dBA = offset + 20 * log10(raw_adc / gain)',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`ALTER TABLE noise_sensor_calibrations ALTER COLUMN gain SET DEFAULT 1`);
  await db.query(`ALTER TABLE noise_sensor_calibrations ALTER COLUMN calibration_offset SET DEFAULT 40`);
  await db.query(`ALTER TABLE noise_sensor_calibrations ALTER COLUMN formula SET DEFAULT 'dBA = offset + 20 * log10(raw_adc / gain)'`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS noise_readings (
      id BIGSERIAL PRIMARY KEY,
      node_id VARCHAR(50) NOT NULL,
      building_id VARCHAR(20) NOT NULL,
      table_name VARCHAR(50) NOT NULL,
      raw_adc NUMERIC NOT NULL,
      calibrated_dba NUMERIC NOT NULL,
      moving_average_dba NUMERIC,
      is_human_activity BOOLEAN NOT NULL DEFAULT FALSE,
      zcr NUMERIC,
      envelope_cv NUMERIC,
      sustained_exceedance BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS noise_violations (
      id BIGSERIAL PRIMARY KEY,
      node_id VARCHAR(50) NOT NULL,
      building_id VARCHAR(20) NOT NULL,
      table_name VARCHAR(50) NOT NULL,
      dba NUMERIC NOT NULL,
      moving_average_dba NUMERIC NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      high_priority BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      addressed_at TIMESTAMPTZ
    )
  `);

  await db.query(`CREATE INDEX IF NOT EXISTS noise_readings_node_idx ON noise_readings(node_id)`);
  // For the per-table health figures (last 5 minutes per node) on the Devices
  // page. CONCURRENTLY so building it on a live database does not stall ingest.
  await db.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS noise_readings_node_time_idx ON noise_readings(node_id, created_at)`);
  await db.query(`CREATE INDEX IF NOT EXISTS noise_readings_building_idx ON noise_readings(building_id)`);
  await db.query(`CREATE INDEX IF NOT EXISTS noise_violations_node_idx ON noise_violations(node_id)`);
  await db.query(`CREATE INDEX IF NOT EXISTS noise_violations_building_idx ON noise_violations(building_id)`);
}

// ============ ADAPTIVE BASELINE LEARNING ============
// Recomputed on a slow cadence — "normal for this table at this hour" moves
// over weeks, not seconds, and the query scans a lot of rows.
const BASELINE_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

async function refreshBaselines() {
  try {
    const settings = await loadNoiseSettings();
    const profiles = await recomputeBaselines(settings.baseline_window_days);
    console.info(`Baseline learning: refreshed ${profiles} node/hour profile(s) from the last ${settings.baseline_window_days} days`);
  } catch (e) {
    console.warn("Baseline refresh failed:", e.message);
  }
}

function startBaselineSweep() {
  refreshBaselines();
  const timer = setInterval(refreshBaselines, BASELINE_SWEEP_INTERVAL_MS);
  timer.unref();
  console.log(`Adaptive baselines active: relearning hourly (fixed threshold stays a floor)`);
}

// ============ DEVICE LIVENESS (OFFLINE DETECTION) ============
// Ingest stamps online=TRUE/last_seen=NOW(); this sweep flips devices back to
// offline once they stop reporting. Threshold configurable via env var.
const OFFLINE_THRESHOLD_SECONDS = Math.max(5, Number(process.env.OFFLINE_THRESHOLD_SECONDS) || 60);
const OFFLINE_SWEEP_INTERVAL_MS = 15 * 1000;

async function sweepStaleDevices() {
  try {
    const result = await db.query(
      `UPDATE devices
       SET online = FALSE
       WHERE online = TRUE AND last_seen < NOW() - ($1 * INTERVAL '1 second')
       RETURNING node_id`,
      [OFFLINE_THRESHOLD_SECONDS]
    );
    if (result.rows.length > 0) {
      console.info(`Marked ${result.rows.length} device(s) offline: ${result.rows.map((row) => row.node_id).join(", ")}`);
    }

    // Coordinators get a longer grace period than tables: they forward in
    // batches, so a missed cycle is normal where a silent table is not.
    const coord = await db.query(
      `UPDATE coordinators
       SET online = FALSE
       WHERE online = TRUE AND last_seen < NOW() - ($1 * INTERVAL '1 second')
       RETURNING coordinator_id,
         (SELECT COUNT(*)::int FROM devices d WHERE d.coordinator_id = coordinators.coordinator_id) AS tables_affected`,
      [OFFLINE_THRESHOLD_SECONDS * 3]
    );
    for (const row of coord.rows) {
      console.warn(`Coordinator ${row.coordinator_id} offline — ${row.tables_affected} table(s) affected`);
    }
  } catch (e) {
    console.error("Offline device sweep failed:", e.message);
  }
}

function startOfflineDeviceSweep() {
  sweepStaleDevices();
  const timer = setInterval(sweepStaleDevices, OFFLINE_SWEEP_INTERVAL_MS);
  timer.unref();
  console.log(`Offline detection active: devices go offline after ${OFFLINE_THRESHOLD_SECONDS}s without readings (sweep every ${OFFLINE_SWEEP_INTERVAL_MS / 1000}s)`);
}

// Health check
app.get("/api/health", async (req, res) => {
  try {
    const r = await db.query("SELECT NOW() as now");
    res.json({ ok: true, dbTime: r.rows[0].now });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Create account
app.post("/api/signup", async (req, res) => {
  try {
    const { full_name, email, password, role } = req.body;
    if (!full_name || !email || !password) {
      return res.status(400).json({ ok: false, error: "Missing required fields" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
    if (!emailValid) {
      return res.status(400).json({ ok: false, error: "Invalid email address" });
    }

    if (!STRONG_PASSWORD(password)) {
      return res.status(400).json({ ok: false, error: PASSWORD_RULE_MESSAGE });
    }

    // Self-registration always creates Staff. Choosing "Library Admin" only
    // files a request (admin_requested) that an existing admin approves on the
    // Users page: the site is on the public internet, so granting admin on the
    // spot would let anyone with the URL manage every building and user. This
    // replaced a shared access code (team choice, 3 Dec 2026) - nothing to hand
    // out or leak, and every new admin is seen by a person first.
    const adminRequested = role === "Library Admin";
    if (adminRequested) {
      logSecurityEvent(req, "signup_admin_requested", { email: normalizedEmail }, "low");
    } else if (role && role !== "Staff") {
      logSecurityEvent(req, "signup_role_escalation_attempt", {
        email: normalizedEmail,
        requested_role: String(role).slice(0, 64),
      });
    }
    const password_hash = await hashPassword(password);
    const r = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, admin_requested)
       VALUES ($1, $2, $3, 'Staff', $4)
       RETURNING id, full_name, email, role, admin_requested`,
      [full_name.trim(), normalizedEmail, password_hash, adminRequested]
    );
    const user = r.rows[0];
    const token = signToken(user);
    res.json({ ok: true, user, token });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "An account with this email already exists" });
    }
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Login
app.post("/api/login", async (req, res) => {
  try {
    const { email, password, mfa_code, mfa_token } = req.body;
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: "Email and password required" });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const r = await db.query(
      `SELECT id, full_name, email, password_hash, role, building_id, is_active FROM users WHERE email = $1`,
      [normalizedEmail]
    );
    if (r.rows.length === 0) {
      await recordLoginAttempt({ user_email: normalizedEmail, success: false, req });
      await maybeCreateAnomalyAlert({ user_email: normalizedEmail, req });
      return res.status(401).json({ ok: false, error: "Invalid email or password" });
    }
    const row = r.rows[0];
    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      await recordLoginAttempt({ user_email: normalizedEmail, user_id: row.id, success: false, req });
      await maybeCreateAnomalyAlert({ user_email: normalizedEmail, req });
      return res.status(401).json({ ok: false, error: "Invalid email or password" });
    }
    if (row.is_active === false) {
      return res.status(403).json({ ok: false, error: "This account has been disabled. Please contact your administrator." });
    }

    const mfaRow = await db.query(
      `SELECT secret, enabled FROM user_mfa WHERE user_id = $1`,
      [row.id]
    );
    const mfaEnabled = !!mfaRow.rows[0]?.enabled;

    if (mfaEnabled) {
      const challengeUser = { id: row.id, email: row.email, role: row.role, building_id: row.building_id };
      const challengeToken = signToken(challengeUser, { mfa_pending: true }, { expiresIn: "10m" });
      if (!mfa_token || !mfa_code) {
        await recordLoginAttempt({ user_email: normalizedEmail, user_id: row.id, success: true, mfa_required: true, req });
        return res.json({ ok: true, mfa_required: true, challenge_token: challengeToken, user: { id: row.id, full_name: row.full_name, email: row.email, role: row.role } });
      }
      try {
        const claims = jwt.verify(mfa_token, MFA_CHALLENGE_SECRET);
        if (!claims.mfa_pending || claims.id !== row.id) {
          return res.status(401).json({ ok: false, error: "Invalid MFA challenge" });
        }
      } catch (error) {
        return res.status(401).json({ ok: false, error: "Expired MFA challenge. Please sign in again." });
      }
      const secret = mfaRow.rows[0].secret;
      if (!verifyMfaCode(secret, mfa_code)) {
        await recordLoginAttempt({ user_email: normalizedEmail, user_id: row.id, success: false, mfa_required: true, req });
        await maybeCreateAnomalyAlert({ user_email: normalizedEmail, req });
        return res.status(401).json({ ok: false, error: "Invalid MFA code" });
      }
    }

    const user = { id: row.id, full_name: row.full_name, email: row.email, role: row.role, building_id: row.building_id };
    const token = sessionTokenFor(user);
    await recordLoginAttempt({ user_email: normalizedEmail, user_id: row.id, success: true, req });
    res.json({ ok: true, user, token, mfa_enabled: mfaEnabled });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Whether "Forgot password" can work right now. Without SMTP no email can be
// sent, and the page used to say "check your email" anyway. On the server's own
// machine the link is shown on screen instead, so it counts as available there.
// Reveals only that email is or is not set up - no account information.
function passwordResetAvailable(req) {
  return smtpConfigured || isLoopbackRequest(req);
}
const RESET_UNAVAILABLE_MESSAGE =
  "Password reset by email is not available yet because email has not been set up on this server. " +
  "Ask a Library Admin to reset your password from the Users page.";

app.get("/api/password-reset/availability", (req, res) => {
  res.json({ ok: true, available: passwordResetAvailable(req) });
});

app.post("/api/password-reset/request", async (req, res) => {
  try {
    // Same answer for every email address, so this does not reveal accounts.
    if (!passwordResetAvailable(req)) {
      return res.status(503).json({ ok: false, code: "EMAIL_UNAVAILABLE", error: RESET_UNAVAILABLE_MESSAGE });
    }
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ ok: false, error: "Email is required" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (enforcePasswordResetRateLimit(normalizedEmail, res)) {
      return;
    }

    const r = await db.query(
      `SELECT id, full_name, email, role, password_hash FROM users WHERE email = $1`,
      [normalizedEmail]
    );

    // The link's host must come from our own list, never from the request: an
    // attacker could send Origin: https://evil.example and the victim's email
    // would carry their reset token to that site. Use the caller's origin only
    // if it is one of the dashboards we serve.
    const defaultFrontendUrl = (process.env.FRONTEND_URL || CORS_ORIGINS[0] || "http://localhost:5173").replace(/\/$/, "");
    const requestOrigin = (req.get("origin") || "").replace(/\/$/, "");
    const frontendUrl = [defaultFrontendUrl, ...CORS_ORIGINS].includes(requestOrigin) ? requestOrigin : defaultFrontendUrl;

    let response = { ok: true };
    if (r.rows.length > 0) {
      const user = r.rows[0];
      const token = createPasswordResetToken(user);
      const emailResult = await sendPasswordResetEmail({
        email: user.email,
        name: user.full_name,
        token,
        frontendUrl,
      });
      // Without SMTP the link used to be returned to whoever asked, so anyone
      // could type an admin's email and take the account over - and since the
      // cloud move "whoever asked" is the whole internet. Now it is only shown
      // to a browser on the server's own machine (local development); in every
      // other case it stays in the server log for the operator.
      if (emailResult?.fallback && emailResult.resetUrl && isLoopbackRequest(req)) {
        response.fallback = true;
        response.resetUrl = emailResult.resetUrl;
      }
    }

    // Always return success to avoid leaking account existence
    res.json(response);
  } catch (e) {
    console.error("Password reset request failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/password-reset/confirm", async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) {
      return res.status(400).json({ ok: false, error: "Token and password are required" });
    }

    if (!STRONG_PASSWORD(password)) {
      return res.status(400).json({ ok: false, error: PASSWORD_RULE_MESSAGE });
    }

    const claims = verifyPasswordResetToken(token);
    const current = await db.query(`SELECT password_hash FROM users WHERE id = $1`, [claims.id]);
    if (!current.rows.length || claims.pwv !== passwordFingerprint(current.rows[0].password_hash)) {
      return res.status(401).json({ ok: false, error: "This reset link has already been used or is no longer valid. Request a new one." });
    }
    const { hashPassword } = await import("./auth.js");
    const password_hash = await hashPassword(password);
    const result = await db.query(
      `UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING id, full_name, email, role`,
      [password_hash, claims.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    // Whoever triggered the reset may have been locked out by someone using
    // their account: sign every existing session out.
    await endSessions(claims.id);

    res.json({ ok: true });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

// Verify a JWT and return the user info inside, or throw if invalid.
function requireAuth(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new Error("No token provided");
  const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  // Every token is signed with the same secret, including two that must never
  // open a session: the MFA challenge (issued after the password but BEFORE the
  // 6-digit code - accepting it here let anyone with a password skip MFA) and
  // the 30-minute password-reset token. Only plain session tokens pass.
  if (claims.mfa_pending || claims.purpose) throw new Error("No token provided");
  // A token carries the role it was issued with and lives 8 h, so demoting,
  // disabling or deleting a user - or changing their password - must end the
  // sessions they already hold. Tokens issued before the user's cut-off fail.
  const cutoff = sessionCutoff.get(String(claims.id));
  if (cutoff !== undefined && !(claims.iat > cutoff)) throw new Error("No token provided");
  return claims;
}

// user id -> unix seconds; tokens issued earlier are rejected. Infinity = the
// account is disabled. Mirrors users.sessions_valid_after / is_active and is
// loaded at boot, so the check costs no database round trip per request.
// Keys are strings: pg returns BIGINT/serial ids as text in some rows and the
// routes parse them to numbers, and 12 !== "12" as a Map key.
const sessionCutoff = new Map();
async function loadSessionCutoffs() {
  const r = await db.query(
    `SELECT id, is_active, EXTRACT(EPOCH FROM sessions_valid_after)::bigint AS after
       FROM users WHERE sessions_valid_after IS NOT NULL OR is_active = FALSE`
  );
  for (const row of r.rows) sessionCutoff.set(String(row.id), row.is_active === false ? Infinity : Number(row.after));
}
// Session token stamped strictly after the user's cut-off. JWT times are whole
// seconds, so a token issued in the same second as a cut-off would otherwise be
// indistinguishable from one issued just before it.
function sessionTokenFor(user) {
  const cutoff = sessionCutoff.get(String(user.id));
  const now = Math.floor(Date.now() / 1000);
  return signToken(user, { iat: Number.isFinite(cutoff) ? Math.max(now, cutoff + 1) : now });
}

// Ends every session the user holds: tokens issued at or before this second
// fail from now on. Fresh ones come from sessionTokenFor().
async function endSessions(userId, { disabled = false } = {}) {
  // The app's clock, not the database's: tokens are stamped with the app's
  // time, and a database a second ahead would reject the fresh token too.
  // Always move past the previous cut-off: sessionTokenFor() may already have
  // stamped a token at previous+1, and it must die with this cut-off too.
  const prev = sessionCutoff.get(String(userId));
  const now = Math.max(Math.floor(Date.now() / 1000), Number.isFinite(prev) ? prev + 1 : 0);
  const r = await db.query(
    `UPDATE users SET sessions_valid_after = to_timestamp($2) WHERE id = $1 RETURNING id`,
    [userId, now]
  );
  sessionCutoff.set(String(userId), !r.rows.length || disabled ? Infinity : now);
}

function isAdmin(claims) {
  return claims.role === "Library Admin";
}

function forbidden(message) {
  const err = new Error(message);
  err.code = "FORBIDDEN";
  return err;
}

// One staff member runs one building, so Staff may only read their own.
// Admins oversee all three. Enforced here rather than in the UI — hiding the
// building picker is presentation, not access control.
function requireBuildingAccess(claims, buildingId) {
  if (isAdmin(claims)) return buildingId;
  if (!claims.building_id) {
    throw forbidden("Your account is not assigned to a building. Ask an administrator.");
  }
  if (String(claims.building_id) !== String(buildingId)) {
    throw forbidden("You can only view the building you are assigned to.");
  }
  return buildingId;
}

// Buildings a caller may see at all — used to scope pickers and alert routing.
function visibleBuildingIds(claims) {
  return isAdmin(claims) ? null : [claims.building_id].filter(Boolean);
}

// Shared status mapping so every route reports auth failures the same way.
function errorStatus(e) {
  if (e.code === "FORBIDDEN") return 403;
  if (e.message === "No token provided") return 401;
  if (e.name === "JsonWebTokenError" || e.name === "TokenExpiredError") return 401;
  return 500;
}

// Update the logged-in user's name and (optionally) password.
app.get("/api/me", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const r = await db.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.building_id, u.created_at, u.is_active, u.admin_requested,
              b.name AS building_name,
              COALESCE(m.enabled, FALSE) AS mfa_enabled
       FROM users u
       LEFT JOIN buildings b ON b.id = u.building_id
       LEFT JOIN user_mfa m ON m.user_id = u.id
       WHERE u.id = $1`,
      [claims.id]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

// Recent sign-ins for the logged-in user, successes and failures both.
//
// Failed attempts were already being recorded — this account has several — but
// nothing showed them to the person they concern, which is the one place that
// information is actually useful. Scoped to the caller's own email: this is a
// personal security view, not an audit tool.
app.get("/api/me/activity", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const email = String(claims.email || "").toLowerCase();

    const logins = await db.query(
      `SELECT success, ip_address, created_at
       FROM login_attempts
       WHERE LOWER(user_email) = $1
       ORDER BY created_at DESC
       LIMIT 8`, [email]);

    const failed = await db.query(
      `SELECT COUNT(*)::int c FROM login_attempts
       WHERE LOWER(user_email) = $1 AND success = FALSE
         AND created_at > NOW() - INTERVAL '30 days'`, [email]);

    // What this person has contributed. Both columns store a display name, so
    // match on either the name or the email to catch older rows.
    //
    // The name comes from the database, not the token: signToken carries only
    // id, email, role and building_id, so reading claims.full_name gave
    // undefined and every count came back zero for users whose rows are stored
    // under their name.
    const nameRow = await db.query(`SELECT full_name FROM users WHERE id = $1`, [claims.id]);
    const name = nameRow.rows[0]?.full_name || "";
    const handled = await db.query(
      `SELECT COUNT(*)::int c FROM noise_violations
       WHERE acknowledged_by IS NOT NULL
         AND (LOWER(acknowledged_by) = $1 OR LOWER(acknowledged_by) = $2)`,
      [email, name.toLowerCase()]);
    const logged = await db.query(
      `SELECT COUNT(*)::int c FROM manual_incidents
       WHERE reported_by IS NOT NULL
         AND (LOWER(reported_by) = $1 OR LOWER(reported_by) = $2)`,
      [email, name.toLowerCase()]);

    res.json({
      ok: true,
      logins: logins.rows,
      failedLast30Days: failed.rows[0].c,
      alertsHandled: handled.rows[0].c,
      incidentsLogged: logged.rows[0].c,
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Turning two-factor off requires the current password, so a walked-away
// session cannot quietly remove the second factor.
app.post("/api/mfa/disable", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const { password } = req.body || {};
    if (!password) {
      return res.status(400).json({ ok: false, error: "Enter your password to turn off two-factor authentication" });
    }
    const u = await db.query(`SELECT password_hash FROM users WHERE id = $1`, [claims.id]);
    if (!u.rows.length) return res.status(404).json({ ok: false, error: "User not found" });
    const valid = await verifyPassword(password, u.rows[0].password_hash);
    if (!valid) return res.status(401).json({ ok: false, error: "That password is not correct" });

    await db.query(`DELETE FROM user_mfa WHERE user_id = $1`, [claims.id]);
    res.json({ ok: true, mfa_enabled: false });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.patch("/api/me", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const { full_name, password, email, current_password } = req.body;

    if (full_name && full_name.length > 120) {
      return res.status(400).json({ ok: false, error: "Name too long" });
    }

    // Changing the password or the login email takes over the account, so a
    // session alone is not enough: anyone at an unlocked laptop, or holding a
    // stolen token, could otherwise lock the owner out. Ask for the current
    // password, and hold new passwords to the same rule as sign-up.
    const me = (await db.query(`SELECT email, password_hash FROM users WHERE id = $1`, [claims.id])).rows[0];
    if (!me) return res.status(401).json({ ok: false, error: "No token provided" });
    const emailChanging = email && String(email).trim().toLowerCase() !== me.email;
    if (password || emailChanging) {
      if (!current_password || !(await verifyPassword(String(current_password), me.password_hash))) {
        return res.status(403).json({ ok: false, error: "Enter your current password to change your password or email." });
      }
    }
    if (password && !STRONG_PASSWORD(password)) {
      return res.status(400).json({ ok: false, error: PASSWORD_RULE_MESSAGE });
    }

    const updates = [];
    const values = [];
    let i = 1;
    if (full_name) { updates.push(`full_name = $${i++}`); values.push(full_name); }
    if (email) {
      const normalizedEmail = String(email).trim().toLowerCase();
      const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
      if (!emailValid) {
        return res.status(400).json({ ok: false, error: "Invalid email address" });
      }
      updates.push(`email = $${i++}`);
      values.push(normalizedEmail);
    }
    if (password) {
      const { hashPassword } = await import("./auth.js");
      const hash = await hashPassword(password);
      updates.push(`password_hash = $${i++}`); values.push(hash);
    }
    if (updates.length === 0) {
      return res.status(400).json({ ok: false, error: "Nothing to update" });
    }
    values.push(claims.id);

    const r = await db.query(
      `UPDATE users SET ${updates.join(", ")} WHERE id = $${i}
       RETURNING id, full_name, email, role, building_id`,
      values
    );
    const updatedUser = r.rows[0];
    // A new password signs out every other session (a thief's included); this
    // device gets a fresh token issued after the cut-off.
    if (password || emailChanging) await endSessions(claims.id);
    const token = sessionTokenFor(updatedUser);
    res.json({ ok: true, user: updatedUser, token });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "This email is already in use" });
    }
    res.status(401).json({ ok: false, error: e.message });
  }
});

app.post("/api/mfa/setup", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const user = await db.query(`SELECT id, full_name, email FROM users WHERE id = $1`, [claims.id]);
    if (user.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    const secret = createMfaSecret();
    const otpauth = buildOtpAuthUrl(user.rows[0], secret);
    const qrCodeDataUrl = await buildQrDataUrl(otpauth);
    await db.query(
      `INSERT INTO user_mfa (user_id, secret, enabled)
       VALUES ($1, $2, FALSE)
       ON CONFLICT (user_id) DO UPDATE SET secret = EXCLUDED.secret, enabled = FALSE, updated_at = NOW()`,
      [claims.id, secret]
    );
    res.json({ ok: true, otpauth, qrCodeDataUrl });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

app.post("/api/mfa/enable", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const { code } = req.body;
    const r = await db.query(`SELECT secret FROM user_mfa WHERE user_id = $1`, [claims.id]);
    if (r.rows.length === 0) {
      return res.status(400).json({ ok: false, error: "MFA setup has not been started" });
    }
    if (!verifyMfaCode(r.rows[0].secret, code)) {
      return res.status(400).json({ ok: false, error: "Invalid MFA code" });
    }
    await db.query(
      `UPDATE user_mfa SET enabled = TRUE, updated_at = NOW() WHERE user_id = $1`,
      [claims.id]
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

app.get("/api/security/alerts", async (req, res) => {
  try {
    requireAdmin(req);
    const r = await db.query(
      `SELECT id, alert_type, severity, title, details, user_email, ip_address, created_at, resolved_at
       FROM security_alerts
       ORDER BY created_at DESC
       LIMIT 50`
    );
    res.json({ ok: true, alerts: r.rows });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

app.patch("/api/security/alerts/:id/resolve", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const r = await db.query(
      `UPDATE security_alerts SET resolved_at = NOW() WHERE id = $1
       RETURNING id, alert_type, severity, title, details, user_email, ip_address, created_at, resolved_at`,
      [req.params.id]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Alert not found" });
    }
    await recordAdminAction(admin.email || "Admin", "Resolved alert", `Resolved alert ${r.rows[0].title} for ${r.rows[0].user_email || 'unknown user'}`);
    res.json({ ok: true, alert: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

const ROLE_CAPABILITIES = {
  "Library Admin": "Configure thresholds, manage staff, view & export analytics, monitor devices.",
  Staff: "Monitor map, acknowledge alerts, manage own profile.",
};

// Who actually holds each role right now, read from the users table rather than
// a hardcoded list that goes stale the moment someone joins or leaves.
async function loadSettingsRoles() {
  const r = await db.query(
    `SELECT role, full_name
     FROM users
     WHERE is_active = TRUE
     ORDER BY role, full_name`
  );

  const holders = new Map(Object.keys(ROLE_CAPABILITIES).map((role) => [role, []]));
  for (const row of r.rows) {
    if (!holders.has(row.role)) holders.set(row.role, []);
    holders.get(row.role).push(row.full_name);
  }

  return [...holders.entries()].map(([role, names]) => [
    role,
    names.length ? names.join(", ") : "No active members",
    ROLE_CAPABILITIES[role] || "Custom role.",
  ]);
}

app.get("/api/settings", async (req, res) => {
  try {
    requireAdmin(req);
    const settingsRes = await db.query(
      `SELECT threshold, sensitivity, updated_at
       FROM settings
       ORDER BY id DESC
       LIMIT 1`
    );
    const auditRes = await db.query(
      `SELECT actor, action, details, created_at
       FROM settings_audit
       ORDER BY created_at DESC
       LIMIT 10`
    );
    const roles = await loadSettingsRoles();
    const settings = settingsRes.rows[0] || {
      threshold: 43,
      sensitivity: 600,
      recovery_threshold: 48,
      ma_window_size: 5,
      sample_interval_ms: 200,
      min_activity_duration_ms: 1500,
      max_activity_duration_ms: 3000,
      human_gap_ms: 500,
      zcr_variability_threshold: 0.15,
      envelope_cv_threshold: 0.25,
      activity_window_ms: 2000,
      updated_at: null,
    };
    res.json({
      ok: true,
      settings: {
        threshold: Number(settings.threshold),
        sensitivity: Number(settings.sensitivity),
        recovery_threshold: Number(settings.recovery_threshold),
        ma_window_size: Number(settings.ma_window_size),
        sample_interval_ms: Number(settings.sample_interval_ms),
        min_activity_duration_ms: Number(settings.min_activity_duration_ms),
        max_activity_duration_ms: Number(settings.max_activity_duration_ms),
        human_gap_ms: Number(settings.human_gap_ms),
        zcr_variability_threshold: Number(settings.zcr_variability_threshold),
        envelope_cv_threshold: Number(settings.envelope_cv_threshold),
        activity_window_ms: Number(settings.activity_window_ms),
        adaptive_baseline_enabled: settings.adaptive_baseline_enabled !== false,
        adaptive_baseline_k: Number(settings.adaptive_baseline_k ?? 3),
        baseline_min_samples: Number(settings.baseline_min_samples ?? 200),
        baseline_window_days: Number(settings.baseline_window_days ?? 14),
        roles,
        audit: auditRes.rows.map((row) => [row.actor, row.action, row.details, row.created_at]),
      },
    });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

app.patch("/api/settings", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const {
      threshold,
      sensitivity,
      recovery_threshold,
      ma_window_size,
      sample_interval_ms,
      min_activity_duration_ms,
      max_activity_duration_ms,
      human_gap_ms,
      zcr_variability_threshold,
      envelope_cv_threshold,
      activity_window_ms,
      adaptive_baseline_enabled,
      adaptive_baseline_k,
      baseline_min_samples,
      baseline_window_days,
    } = req.body;

    // A PATCH updates what it names and leaves the rest alone. The UPDATE below
    // writes all fifteen columns, so an omitted field used to fall back to a
    // hardcoded default and silently overwrite whatever was configured. The
    // Settings page sends only { threshold, sensitivity }, so saving the
    // threshold would have reverted every tuning value — including turning
    // adaptive baselines back on, since an absent boolean defaulted to true.
    // Harmless while every stored value still equals its default, which is
    // exactly why it would have gone unnoticed until someone tuned something.
    const current = (await db.query(
      `SELECT * FROM settings ORDER BY id DESC LIMIT 1`
    )).rows[0] || {};

    // Provided value if usable, else what is stored, else the built-in default.
    const num = (provided, column, fallback, lo, hi, round = false) => {
      const source = provided === undefined || provided === null || provided === ""
        ? current[column]
        : provided;
      const value = Number(source);
      if (!Number.isFinite(value)) return fallback;
      const clamped = Math.max(lo, Math.min(hi, value));
      return round ? Math.round(clamped) : clamped;
    };

    const safeThreshold = num(threshold, "threshold", 43, 35, 60);
    const safeSensitivity = num(sensitivity, "sensitivity", 600, 400, 800);
    const safeRecoveryThreshold = num(recovery_threshold, "recovery_threshold", 48, 35, 55);
    const safeMaWindowSize = num(ma_window_size, "ma_window_size", 5, 1, 20);
    const safeSampleInterval = num(sample_interval_ms, "sample_interval_ms", 200, 50, 500);
    const safeMinActivityDuration = num(min_activity_duration_ms, "min_activity_duration_ms", 1500, 500, 5000);
    const safeMaxActivityDuration = num(max_activity_duration_ms, "max_activity_duration_ms", 3000, safeMinActivityDuration, 8000);
    const safeHumanGap = num(human_gap_ms, "human_gap_ms", 500, 100, 1000);
    const safeZcrVariability = num(zcr_variability_threshold, "zcr_variability_threshold", 0.15, 0.01, 1);
    const safeEnvCvThreshold = num(envelope_cv_threshold, "envelope_cv_threshold", 0.25, 0.01, 1);
    const safeActivityWindow = num(activity_window_ms, "activity_window_ms", 2000, 500, 5000);
    const safeAdaptiveEnabled = adaptive_baseline_enabled === undefined
      ? (current.adaptive_baseline_enabled === undefined ? true : Boolean(current.adaptive_baseline_enabled))
      : Boolean(adaptive_baseline_enabled);
    // k below ~1.5 makes the learned threshold hug the median and alert on
    // ordinary variation; above ~6 it effectively disables detection.
    const safeAdaptiveK = num(adaptive_baseline_k, "adaptive_baseline_k", 3, 1.5, 6);
    const safeBaselineMinSamples = num(baseline_min_samples, "baseline_min_samples", 200, 30, 5000, true);
    const safeBaselineWindowDays = num(baseline_window_days, "baseline_window_days", 14, 1, 90, true);

    const r = await db.query(
      `UPDATE settings
       SET threshold = $1,
           sensitivity = $2,
           recovery_threshold = $3,
           ma_window_size = $4,
           sample_interval_ms = $5,
           min_activity_duration_ms = $6,
           max_activity_duration_ms = $7,
           human_gap_ms = $8,
           zcr_variability_threshold = $9,
           envelope_cv_threshold = $10,
           activity_window_ms = $11,
           adaptive_baseline_enabled = $12,
           adaptive_baseline_k = $13,
           baseline_min_samples = $14,
           baseline_window_days = $15,
           updated_at = NOW()
       WHERE id = (SELECT id FROM settings ORDER BY id DESC LIMIT 1)
       RETURNING threshold, sensitivity, recovery_threshold, ma_window_size,
                 sample_interval_ms, min_activity_duration_ms, max_activity_duration_ms,
                 human_gap_ms, zcr_variability_threshold, envelope_cv_threshold, activity_window_ms,
                 adaptive_baseline_enabled, adaptive_baseline_k, baseline_min_samples,
                 baseline_window_days, updated_at`,
      [
        safeThreshold,
        safeSensitivity,
        safeRecoveryThreshold,
        safeMaWindowSize,
        safeSampleInterval,
        safeMinActivityDuration,
        safeMaxActivityDuration,
        safeHumanGap,
        safeZcrVariability,
        safeEnvCvThreshold,
        safeActivityWindow,
        safeAdaptiveEnabled,
        safeAdaptiveK,
        safeBaselineMinSamples,
        safeBaselineWindowDays,
      ]
    );

    if (r.rows.length === 0) {
      const created = await db.query(
        `INSERT INTO settings (
           threshold, sensitivity, recovery_threshold, ma_window_size,
           sample_interval_ms, min_activity_duration_ms, max_activity_duration_ms,
           human_gap_ms, zcr_variability_threshold, envelope_cv_threshold,
           activity_window_ms
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING threshold, sensitivity, recovery_threshold, ma_window_size,
                   sample_interval_ms, min_activity_duration_ms, max_activity_duration_ms,
                   human_gap_ms, zcr_variability_threshold, envelope_cv_threshold, activity_window_ms, updated_at`,
        [
          safeThreshold,
          safeSensitivity,
          safeRecoveryThreshold,
          safeMaWindowSize,
          safeSampleInterval,
          safeMinActivityDuration,
          safeMaxActivityDuration,
          safeHumanGap,
          safeZcrVariability,
          safeEnvCvThreshold,
          safeActivityWindow,
        ]
      );
      res.json({ ok: true, settings: { ...created.rows[0], roles: await loadSettingsRoles(), audit: [] } });
      return;
    }

    await db.query(
      `INSERT INTO settings_audit (actor, action, details)
       VALUES ($1, $2, $3)`,
      [admin.full_name || admin.email || "Admin", "Updated settings", `Threshold ${safeThreshold} dBA · Sensitivity ${safeSensitivity}ms`]
    );

    const auditRes = await db.query(
      `SELECT actor, action, details, created_at
       FROM settings_audit
       ORDER BY created_at DESC
       LIMIT 10`
    );

    res.json({
      ok: true,
      settings: {
        threshold: Number(r.rows[0].threshold),
        sensitivity: Number(r.rows[0].sensitivity),
        recovery_threshold: Number(r.rows[0].recovery_threshold),
        ma_window_size: Number(r.rows[0].ma_window_size),
        sample_interval_ms: Number(r.rows[0].sample_interval_ms),
        min_activity_duration_ms: Number(r.rows[0].min_activity_duration_ms),
        max_activity_duration_ms: Number(r.rows[0].max_activity_duration_ms),
        human_gap_ms: Number(r.rows[0].human_gap_ms),
        zcr_variability_threshold: Number(r.rows[0].zcr_variability_threshold),
        envelope_cv_threshold: Number(r.rows[0].envelope_cv_threshold),
        activity_window_ms: Number(r.rows[0].activity_window_ms),
        adaptive_baseline_enabled: r.rows[0].adaptive_baseline_enabled !== false,
        adaptive_baseline_k: Number(r.rows[0].adaptive_baseline_k),
        baseline_min_samples: Number(r.rows[0].baseline_min_samples),
        baseline_window_days: Number(r.rows[0].baseline_window_days),
        roles: await loadSettingsRoles(),
        audit: auditRes.rows.map((row) => [row.actor, row.action, row.details, row.created_at]),
      },
    });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

app.patch("/api/floor-position", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const { building_id, node_id, table_name, x, y } = req.body;
    if (!building_id || !node_id || !table_name || !Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) {
      return res.status(400).json({ ok: false, error: "Missing or invalid floor position data" });
    }
    // Every other building-specific route checks this; this one did not, so a
    // staff member could reposition tables in a building they cannot even view.
    requireBuildingAccess(claims, building_id);

    const safeX = Math.max(0, Math.round(Number(x)));
    const safeY = Math.max(0, Math.round(Number(y)));

    await db.query(
      `INSERT INTO floor_positions (building_id, node_id, table_name, x, y)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT floor_positions_building_node_key
       DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y, table_name = EXCLUDED.table_name`,
      [building_id, node_id, table_name, safeX, safeY]
    );

    res.json({ ok: true });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// The whole per-reading pipeline, shared by the single and batch endpoints so
// the two can never drift apart. Returns a plain result object; the callers
// decide how to shape the HTTP response.
// How long the table light stays red after the last reading flagged as speech.
//
// The light is lit by a CONFIRMED conversation but kept lit by speech still
// being FLAGGED - two signals for two jobs. An earlier version used
// confirmations for both, with an 8 s hold, on the strength of four gaps that
// all read 4.0 s. A full conversation on 19 Sep showed what that sample hid:
// while someone talked continuously, speech was flagged every 2-8 s but
// confirmations arrived only every 19-36 s. With an 8 s hold the light
// flickered off mid-sentence.
//
// Flagged readings are usually dense enough to track talking, but not always:
// in the same conversation the classifier went 18 s and 32 s without flagging
// anything while the speaker kept talking. Replaying that conversation:
//
//   hold   off mid-conversation   dark after speech stops
//   10 s          2                      11 s
//   15 s          2                      16 s   (strictly worse than 10)
//   20 s          1                      21 s   <- chosen
//   35 s          0                      36 s
//
// No hold gives both. 20 s halves the drop-outs, and a light that goes dark
// mid-sentence reads as a fault far more than one that is slow to release.
// Revisit once detection sensitivity improves - the drop-outs are gaps in the
// classifier, not in this rule, and 10 s is the better setting once they close.
const LED_LIVE_SECONDS = Math.max(5, Number(process.env.LED_LIVE_SECONDS) || 20);

// How recently a conversation must have been confirmed for flagged speech to
// keep the light on. Matches the episode window, so an alert left open from
// earlier in the evening cannot be revived by a single flagged word later.
const LED_EPISODE_SECONDS = Math.max(60, Number(process.env.EPISODE_GAP_SECONDS) || 300);

// What the light on the TABLE shows - which is not the same question the
// dashboard answers.
//
// It used to mirror the stored device state, which stays at "violation" until a
// librarian acknowledges the alert. So a group got loud, saw red, went quiet -
// and the light stayed red, however quiet they became. The indicator's whole
// purpose is to let people correct themselves without anyone walking over, and
// a light they cannot turn off by behaving teaches them to ignore it.
//
// The two audiences now get two answers:
//   table LED  "are we too loud right now?"      - follows the conversation
//   dashboard  "does anything need handling?"    - the alert stays open
// An alert left open after the table has quietened is the librarian's to
// close, most often as "quiet again on its own" - which is exactly the
// self-correction this is meant to produce, and now it can be counted.
async function tableIndicatorState({ nodeId, snoozed, currentDba, threshold }) {
  if (snoozed) return "snoozed";

  // Hysteresis: hard to switch on, easy to keep on.
  //
  // ON needs a confirmed conversation - an open alert from the current episode -
  // so a single word or a cough never lights the table.
  //
  // STAYS ON while speech is still being flagged on this table. Flagged readings
  // arrive every few seconds during talking, where confirmations can be half a
  // minute apart, so anchoring the hold to them is what stops mid-sentence
  // flicker.
  //
  // An alert just opened has no last_confirmed_at yet, so fall back to when it
  // began.
  const live = await db.query(
    `SELECT v.high_priority
     FROM noise_violations v
     WHERE v.node_id = $1
       AND v.addressed_at IS NULL
       AND COALESCE(v.last_confirmed_at, v.created_at) > NOW() - ($3 * INTERVAL '1 second')
       AND EXISTS (
         SELECT 1 FROM noise_readings r
         WHERE r.node_id = $1
           AND r.is_human_activity
           AND r.created_at > NOW() - ($2 * INTERVAL '1 second')
       )
     ORDER BY v.created_at DESC
     LIMIT 1`,
    [nodeId, LED_LIVE_SECONDS, LED_EPISODE_SECONDS]
  );
  if (live.rows.length > 0) {
    // Escalation flickers only while the table is STILL loud. A table that has
    // gone quiet has nothing left to be told; the unhandled alert is the
    // librarian's concern, and it stays escalated on the dashboard.
    return live.rows[0].high_priority ? "escalation" : "violation";
  }

  // Loud this second but not yet a confirmed conversation - the brief blip.
  if (Number.isFinite(currentDba) && Number.isFinite(threshold) && currentDba >= threshold) {
    return "warning";
  }
  return "normal";
}

async function processReading({ node_id, building_id, table_name, raw_adc, waveform, envelope, zcr, envelope_cv }) {
  if (!node_id || !building_id || !table_name || raw_adc === undefined || raw_adc === null) {
    return { status: 400, error: "Missing required noise reading fields" };
  }

  {
    const settings = await loadNoiseSettings();

    const deviceState = await db.query(
      `SELECT disabled, snooze_reason,
              (snoozed_until IS NOT NULL AND snoozed_until > NOW()) AS snoozed
       FROM devices WHERE node_id = $1`,
      [node_id]
    );
    if (deviceState.rows.length === 0) {
      return { status: 404, error: `Unknown node ${node_id}. Register the device first.` };
    }
    if (deviceState.rows[0].disabled) {
      return { status: 200, data: { ignored: true, reason: "device disabled" } };
    }
    // Snoozed: keep measuring and keep the live level on screen, but raise no
    // alert. Staff already know why this table is loud.
    const snoozed = Boolean(deviceState.rows[0].snoozed);

    const calibration = await getSensorCalibration(node_id, building_id, table_name);
    const calibratedDba = calibrateAdcReading(raw_adc, calibration);

    // What counts as "too loud" for this table, given how loud its room is right
    // now. Falls back to the configured threshold until two minutes of readings
    // exist to learn from.
    const baseline = await loadRoomFloor(node_id);
    const threshold = resolveThreshold(baseline, settings);
    const activeSettings = { ...settings, threshold: threshold.value };

    const classification = await classifyAcousticActivity({
      envelope,
      rawSamples: waveform,
      zcr,
      envelopeCv: envelope_cv,
      calibratedDba,
      settings: activeSettings,
    });

    const movingAverageDba = classification.isHumanActivity
      ? await computeMovingAverage(node_id, calibratedDba, activeSettings.ma_window_size)
      : null;

    // Persist first so the reading we just took counts toward its own window.
    await persistNoiseReading({
      nodeId: node_id,
      buildingId: building_id,
      tableName: table_name,
      rawAdc: raw_adc,
      calibratedDba,
      movingAverageDba,
      isHumanActivity: classification.isHumanActivity,
      zcr: classification.zcr,
      envelopeCv: classification.envelopeCv,
      speechScore: classification.speechScore,
      modulationDepth: classification.modulationDepth,
      activeFraction: classification.activeFraction,
      medianRatio: classification.medianRatio,
      sustainedExceedance: false,
      snoozed,
    });

    await updateDeviceCurrentReading(node_id, calibratedDba, activeSettings.threshold);

    const exceedance = classification.isHumanActivity && !snoozed
      ? await evaluateSustainedExceedance({ nodeId: node_id, settings: activeSettings })
      : { confirmed: false, action: snoozed ? "snoozed" : "idle", count: 0, durationMs: 0 };

    let violation = null;
    if (exceedance.confirmed) {
      await markSustainedExceedance(node_id);

      // One alert per episode. recordConfirmedViolation decides whether this
      // confirmation opens a new alert or extends the one already open, and
      // reports which it did — the caller no longer guesses from a time window.
      //
      // The old guard checked for an unaddressed alert created in the last two
      // minutes, so a conversation lasting longer than that stopped matching
      // its own alert and opened another every couple of minutes.
      violation = await recordConfirmedViolation({
        nodeId: node_id,
        buildingId: building_id,
        tableName: table_name,
        dba: calibratedDba,
        movingAverageDba: movingAverageDba ?? calibratedDba,
        durationMs: exceedance.durationMs,
      });

      if (!violation.extended) {
        console.info(`Noise violation confirmed for ${table_name} (${node_id}) — counter=${violation.violationCounter}, highPriority=${violation.highPriority}`);

        await publishViolationPacket({
          nodeId: node_id,
          tableName: table_name,
          buildingId: building_id,
          movingAverageDba: movingAverageDba ?? calibratedDba,
          action: violation.highPriority ? "escalation" : "violation",
          highPriority: violation.highPriority,
        });

        // Only a new episode is worth an email. Re-notifying every couple of
        // minutes for the same continuing conversation is how staff learn to
        // filter these to a folder they never open.
        if (violation.id) {
          try {
            await notifyViolation({
              violation: { id: violation.id, node_id, building_id, table_name, dba: calibratedDba },
              kind: "new_violation",
            });
          } catch (notifyError) {
            console.warn("Violation notification failed:", notifyError.message);
          }
        }
      }
    }

    const ledState = await tableIndicatorState({
      nodeId: node_id,
      snoozed,
      currentDba: calibratedDba,
      // resolveThreshold returns { value, source, ... }; the indicator wants
      // the number itself, the same one the pipeline gated on.
      threshold: activeSettings.threshold,
    });

    return {
      status: 200,
      data: {
        node_id,
        led_state: ledState,
        calibratedDba,
        movingAverageDba,
        classification,
        exceedance,
        violation,
        threshold,
        snoozed,
        snoozeReason: snoozed ? deviceState.rows[0].snooze_reason : null,
      },
    };
  }
}

// 18650 voltage under a light load -> charge %. A Li-ion cell's curve is flat
// in the middle, so this is a guide (+/- ~10 %), not a fuel gauge.
const LIION_CURVE = [[4200, 100], [4100, 90], [4000, 80], [3900, 65], [3800, 50],
                     [3700, 35], [3600, 20], [3500, 10], [3400, 5], [3300, 0]];
function batteryPercent(mv) {
  if (mv >= LIION_CURVE[0][0]) return 100;
  for (let i = 1; i < LIION_CURVE.length; i++) {
    const [v1, p1] = LIION_CURVE[i - 1];
    const [v0, p0] = LIION_CURVE[i];
    if (mv >= v0) return Math.round(p0 + ((mv - v0) * (p1 - p0)) / (v1 - v0));
  }
  return 0;
}

// Out-of-range values mean a wiring fault, not a battery level: ignored.
async function recordBattery(nodeId, mv) {
  const v = Number(mv);
  if (!nodeId || !Number.isInteger(v) || v < 2500 || v > 4500) return;
  await db.query(
    `UPDATE devices SET battery_mv = $2, battery_at = NOW(), battery = $3 WHERE node_id = $1`,
    [nodeId, v, batteryPercent(v)]
  );
}

app.post("/api/noise/readings", requireIngestKey, async (req, res) => {
  try {
    const result = await processReading(req.body || {});
    if (!result.error) await recordBattery(req.body?.node_id, req.body?.battery_mv);
    if (result.error) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    res.json({ ok: true, data: result.data });
  } catch (e) {
    console.error("Noise reading ingest failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// A zone coordinator forwards every table it collected in one request. One
// bad reading must not sink the rest of the zone, so each is processed
// independently and reported on separately.
app.post("/api/noise/readings/batch", requireIngestKey, async (req, res) => {
  try {
    const { coordinator_id, building_id, zone, readings, wifi_rssi, firmware } = req.body || {};
    if (!Array.isArray(readings) || readings.length === 0) {
      return res.status(400).json({ ok: false, error: "readings must be a non-empty array" });
    }
    if (readings.length > MAX_BATCH_READINGS) {
      return res.status(400).json({ ok: false, error: `A batch may carry at most ${MAX_BATCH_READINGS} readings` });
    }

    if (coordinator_id) {
      await db.query(
        `INSERT INTO coordinators (coordinator_id, building_id, zone, last_seen, online, wifi_rssi, firmware)
         VALUES ($1, $2, $3, NOW(), TRUE, $4, $5)
         ON CONFLICT (coordinator_id) DO UPDATE SET
           building_id = COALESCE(EXCLUDED.building_id, coordinators.building_id),
           zone = COALESCE(EXCLUDED.zone, coordinators.zone),
           wifi_rssi = COALESCE(EXCLUDED.wifi_rssi, coordinators.wifi_rssi),
           firmware = COALESCE(EXCLUDED.firmware, coordinators.firmware),
           last_seen = NOW(), online = TRUE`,
        [coordinator_id, building_id || null, zone || null,
         Number.isInteger(wifi_rssi) && wifi_rssi < 0 && wifi_rssi > -120 ? wifi_rssi : null,
         typeof firmware === "string" ? firmware.slice(0, 40) : null]
      );
    }

    const results = [];
    for (const reading of readings) {
      try {
        const merged = { building_id, ...reading };
        const outcome = await processReading(merged);
        results.push({
          node_id: reading.node_id ?? null,
          ok: !outcome.error,
          error: outcome.error ?? null,
          ...(outcome.data ? { data: outcome.data } : {}),
        });
        if (!outcome.error) await recordBattery(reading.node_id, reading.battery_mv);
        if (coordinator_id && reading.node_id && !outcome.error) {
          await db.query(
            `UPDATE devices SET coordinator_id = $2 WHERE node_id = $1 AND coordinator_id IS DISTINCT FROM $2`,
            [reading.node_id, coordinator_id]
          );
        }
      } catch (e) {
        console.error(`Batch reading failed for ${reading?.node_id}:`, e.message);
        results.push({ node_id: reading?.node_id ?? null, ok: false, error: e.message });
      }
    }

    const accepted = results.filter((r) => r.ok).length;

    // A flat list for the coordinator, kept deliberately separate from
    // `results`. The ESP32 has no JSON parser and scans the response as text;
    // picking led_state out of `results` means matching a node to a field
    // several objects deep, and a single rejected table shifts the alignment.
    // One short array of {n,s} pairs with no nesting cannot be misread.
    const led = results
      .filter((r) => r.ok && r.node_id && r.data?.led_state)
      .map((r) => ({ n: r.node_id, s: r.data.led_state }));

    res.json({ ok: true, coordinator_id: coordinator_id || null, accepted, rejected: results.length - accepted, led, results });
  } catch (e) {
    console.error("Batch ingest failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.patch("/api/noise/tables/:nodeId/address", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const nodeId = String(req.params.nodeId || "").trim();
    if (!nodeId) {
      return res.status(400).json({ ok: false, error: "Missing node ID" });
    }
    // Staff may only clear escalation on tables in their own building.
    const device = await db.query(`SELECT building_id FROM devices WHERE node_id = $1`, [nodeId]);
    if (device.rows.length === 0) return res.status(404).json({ ok: false, error: "Device not found" });
    requireBuildingAccess(claims, device.rows[0].building_id);
    await resetEscalationForNode(nodeId);
    res.json({ ok: true, node_id: nodeId, addressed: true });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// The list the UI renders its outcome buttons from, so the options can never
// drift out of step with what the server will accept.
app.get("/api/violation-outcomes", async (req, res) => {
  try {
    requireAuth(req);
    res.json({ ok: true, outcomes: VIOLATION_OUTCOMES });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.post("/api/violations/:id/acknowledge", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: "Invalid violation ID" });
    }

    // An outcome is required — a handled alert with no recorded reason is the
    // gap this whole feature exists to close.
    const outcome = String(req.body?.outcome || "").trim();
    if (!outcome) {
      return res.status(400).json({ ok: false, error: "Select what resolved this alert" });
    }
    if (!isValidOutcome(outcome)) {
      return res.status(400).json({ ok: false, error: `Unknown outcome "${outcome}"` });
    }

    // The note is optional context now that the outcome carries the meaning.
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 500) : "";

    let handlerName = claims.email || "Staff";
    try {
      const u = await db.query(`SELECT full_name FROM users WHERE id = $1`, [claims.id]);
      if (u.rows[0]?.full_name) handlerName = u.rows[0].full_name;
    } catch { /* fall back to email */ }

    const violation = await db.query(`SELECT building_id FROM noise_violations WHERE id = $1`, [id]);
    if (violation.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Violation not found" });
    }
    requireBuildingAccess(claims, violation.rows[0].building_id);

    const updated = await acknowledgeViolation({ violationId: id, outcome, note, acknowledgedBy: handlerName });
    if (!updated) {
      return res.status(404).json({ ok: false, error: "Violation not found or already addressed" });
    }

    const label = VIOLATION_OUTCOMES.find((o) => o.id === outcome)?.label || outcome;
    await recordAdminAction(
      handlerName,
      "Handled noise alert",
      `Table ${updated.table_name} (${updated.node_id}) — ${label}${note ? ` — "${note}"` : ""}`
    );
    res.json({ ok: true, data: updated });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// In-app alert feed. logNotification writes one row per channel, so the feed
// reads the in_app rows only — the email rows are a delivery record, not a
// second alert.
app.get("/api/notifications", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const allowed = visibleBuildingIds(claims);

    if (allowed !== null && allowed.length === 0) {
      return res.json({ ok: true, notifications: [] });
    }

    const scoped = allowed !== null;
    const r = await db.query(
      `SELECT n.id, n.violation_id, n.node_id, n.building_id, n.table_name,
              n.subject, n.body, n.kind, n.created_at,
              v.addressed_at
       FROM notification_log n
       LEFT JOIN noise_violations v ON v.id = n.violation_id
       WHERE n.channel = 'in_app'
         ${scoped ? "AND n.building_id = $1" : ""}
       ORDER BY n.created_at DESC
       LIMIT 50`,
      scoped ? [allowed[0]] : []
    );

    res.json({
      ok: true,
      notifications: r.rows.map((row) => ({
        id: String(row.id),
        violationId: row.violation_id ? String(row.violation_id) : null,
        nodeId: row.node_id,
        buildingId: row.building_id,
        table: row.table_name,
        subject: row.subject,
        body: row.body,
        kind: row.kind,
        at: row.created_at,
        resolved: Boolean(row.addressed_at),
      })),
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// What the system has learned about each table, and the threshold that
// learning currently produces. Shown in the UI so the adaptive behaviour is
// inspectable rather than a black box.
app.get("/api/baselines", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const allowed = visibleBuildingIds(claims);
    if (allowed !== null && allowed.length === 0) {
      return res.json({ ok: true, baselines: [] });
    }

    const settings = await loadNoiseSettings();

    // Admins may ask for a specific building (the Analytics page is always
    // scoped to one); staff are pinned to theirs regardless of what they ask.
    const requested = String(req.query.buildingId || "").trim();
    let buildingId = null;
    if (allowed === null) {
      buildingId = requested || null;
    } else {
      buildingId = allowed[0];
      if (requested) requireBuildingAccess(claims, requested);
    }

    // Full 24-hour profile per table, so the learned shape of the day is
    // inspectable rather than just the current hour.
    const r = await db.query(
      `SELECT d.node_id, d.table_name, d.zone, d.building_id,
              b.hour_of_day, b.sample_count, b.median_dba, b.iqr_dba, b.updated_at,
              EXTRACT(HOUR FROM NOW())::int AS current_hour
       FROM devices d
       LEFT JOIN noise_baselines b ON b.node_id = d.node_id
       ${buildingId ? "WHERE d.building_id = $1" : ""}
       ORDER BY d.building_id, d.table_name, b.hour_of_day`,
      buildingId ? [buildingId] : []
    );

    const currentHour = r.rows[0]?.current_hour ?? null;
    const byNode = new Map();

    for (const row of r.rows) {
      if (!byNode.has(row.node_id)) {
        byNode.set(row.node_id, {
          nodeId: row.node_id,
          table: row.table_name,
          zone: row.zone,
          buildingId: row.building_id,
          updatedAt: null,
          hours: Array.from({ length: 24 }, (_, hour) => ({
            hour,
            sampleCount: 0,
            medianDba: null,
            iqrDba: null,
            effectiveThreshold: settings.threshold,
            source: "learning",
          })),
        });
      }
      if (row.hour_of_day === null) continue;

      const entry = byNode.get(row.node_id);
      const baseline = {
        sampleCount: Number(row.sample_count),
        median: Number(row.median_dba),
        iqr: Number(row.iqr_dba),
      };
      const resolved = resolveThreshold(baseline, settings);
      entry.hours[row.hour_of_day] = {
        hour: row.hour_of_day,
        sampleCount: baseline.sampleCount,
        medianDba: Number(baseline.median.toFixed(1)),
        iqrDba: Number(baseline.iqr.toFixed(1)),
        effectiveThreshold: resolved.value,
        source: resolved.source,
      };
      if (row.updated_at && (!entry.updatedAt || row.updated_at > entry.updatedAt)) {
        entry.updatedAt = row.updated_at;
      }
    }

    const baselines = [...byNode.values()].map((entry) => ({
      ...entry,
      current: entry.hours[currentHour] ?? null,
      learnedHours: entry.hours.filter((h) => h.source === "adaptive").length,
      totalSamples: entry.hours.reduce((sum, h) => sum + h.sampleCount, 0),
    }));

    res.json({
      ok: true,
      baselines,
      currentHour,
      config: {
        enabled: settings.adaptive_baseline_enabled,
        k: settings.adaptive_baseline_k,
        minSamples: settings.baseline_min_samples,
        windowDays: settings.baseline_window_days,
        fixedThreshold: settings.threshold,
      },
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Force a relearn instead of waiting for the hourly sweep.
app.post("/api/baselines/recompute", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const settings = await loadNoiseSettings();
    const profiles = await recomputeBaselines(settings.baseline_window_days);
    await recordAdminAction(
      admin.email || "Admin",
      "Recomputed noise baselines",
      `Relearned ${profiles} node/hour profile(s) from the last ${settings.baseline_window_days} days`
    );
    res.json({ ok: true, profiles });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Zone coordinators and what each one carries. A dead coordinator is one fault
// affecting N tables, and reporting it that way is the whole point of modelling
// them separately from the tables themselves.
app.get("/api/coordinators", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const allowed = visibleBuildingIds(claims);
    if (allowed !== null && allowed.length === 0) return res.json({ ok: true, coordinators: [] });

    const requested = String(req.query.buildingId || "").trim();
    let buildingId = allowed === null ? (requested || null) : allowed[0];
    if (allowed !== null && requested) requireBuildingAccess(claims, requested);

    const r = await db.query(
      `SELECT c.coordinator_id, c.building_id, c.zone, c.online, c.last_seen, c.wifi_rssi, c.firmware,
              COUNT(d.node_id)::int AS tables,
              COUNT(d.node_id) FILTER (WHERE d.online)::int AS tables_online
       FROM coordinators c
       LEFT JOIN devices d ON d.coordinator_id = c.coordinator_id
       ${buildingId ? "WHERE c.building_id = $1" : ""}
       GROUP BY c.coordinator_id, c.building_id, c.zone, c.online, c.last_seen, c.wifi_rssi, c.firmware
       ORDER BY c.building_id, c.zone`,
      buildingId ? [buildingId] : []
    );

    res.json({
      ok: true,
      coordinators: r.rows.map((row) => ({
        coordinatorId: row.coordinator_id,
        buildingId: row.building_id,
        zone: row.zone,
        online: row.online,
        lastSeen: row.last_seen,
        tables: row.tables,
        tablesOnline: row.tables_online,
        wifiRssi: row.wifi_rssi,
        firmware: row.firmware,
        // What a librarian actually needs to know when this goes red.
        impact: row.online ? null : `${row.tables} table${row.tables === 1 ? "" : "s"} offline`,
      })),
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// ============ TRAINING SAMPLES (ground truth collection) ============

// Labels a person can attach in the field. "speech" and "impact" are the two
// that matter; the rest give context when fitting.
const SAMPLE_LABELS = ["speech", "impact", "repeated_impact", "quiet", "equipment", "other"];

// Posted by a node when someone types `label <class>` on its serial console.
// Unauthenticated like the readings endpoint — it comes from hardware, and it
// is gated by the same ingest key when one is set.
app.post("/api/training-samples", requireIngestKey, async (req, res) => {
  try {
    const { node_id, label, envelope, note } = req.body || {};
    if (!node_id) return res.status(400).json({ ok: false, error: "Missing node_id" });
    if (!SAMPLE_LABELS.includes(label)) {
      return res.status(400).json({ ok: false, error: `label must be one of: ${SAMPLE_LABELS.join(", ")}` });
    }
    if (!Array.isArray(envelope) || envelope.length < 16) {
      return res.status(400).json({ ok: false, error: "envelope must be an array of at least 16 values" });
    }

    // Score it with the live classifier so every sample records what the system
    // WOULD have decided. That is what makes accuracy measurable later.
    const analysis = analyseEnvelope(envelope);

    const r = await db.query(
      `INSERT INTO training_samples
        (node_id, label, envelope, band_ratio, modulation_depth, active_fraction,
         median_ratio, dominant_hz, predicted, note)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        node_id, label, JSON.stringify(envelope),
        analysis.bandRatio ?? null, analysis.modulationDepth ?? null,
        analysis.activeFraction ?? null, analysis.medianRatio ?? null,
        analysis.dominantHz ?? null, analysis.isDisturbance ?? null,
        typeof note === "string" ? note.slice(0, 200) : null,
      ]
    );

    const counts = await db.query(
      `SELECT label, COUNT(*)::int AS n FROM training_samples GROUP BY label ORDER BY label`
    );

    res.json({
      ok: true,
      id: String(r.rows[0].id),
      predicted: analysis.isDisturbance,
      rejectedBecause: analysis.rejectedBecause,
      features: {
        band: analysis.bandRatio, depth: analysis.modulationDepth,
        active: analysis.activeFraction, median: analysis.medianRatio,
        dominantHz: analysis.dominantHz,
      },
      totals: Object.fromEntries(counts.rows.map((row) => [row.label, row.n])),
    });
  } catch (e) {
    console.error("Training sample failed:", e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Re-runs the current classifier over every stored recording and updates what
// it would decide. This is the payoff of scoring on the server rather than on
// the node: when the algorithm changes, the whole history can be re-judged
// instead of only new samples reflecting the improvement.
app.post("/api/training-samples/rescore", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const rows = await db.query(`SELECT id, envelope FROM training_samples`);

    let changed = 0;
    for (const row of rows.rows) {
      const a = analyseEnvelope(row.envelope);
      const r = await db.query(
        `UPDATE training_samples
         SET predicted = $2, band_ratio = $3, modulation_depth = $4,
             active_fraction = $5, median_ratio = $6, dominant_hz = $7
         WHERE id = $1 AND predicted IS DISTINCT FROM $2
         RETURNING id`,
        [row.id, a.isDisturbance ?? null, a.bandRatio ?? null, a.modulationDepth ?? null,
         a.activeFraction ?? null, a.medianRatio ?? null, a.dominantHz ?? null]
      );
      if (r.rowCount) changed += 1;
    }

    await recordAdminAction(admin.email || "Admin", "Rescored training samples",
      `Re-ran the classifier over ${rows.rowCount} sample(s); ${changed} verdict(s) changed`);
    res.json({ ok: true, total: rows.rowCount, changed });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// How the classifier is doing against the labelled samples so far.
app.get("/api/training-samples/accuracy", async (req, res) => {
  try {
    requireAdmin(req);
    const r = await db.query(
      `SELECT label, COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE predicted)::int AS predicted_disturbance
       FROM training_samples GROUP BY label ORDER BY label`
    );

    // The requirement is conversational noise ONLY, so speech is the sole class
    // that should raise an alert. Impacts — single or repeated — are noise the
    // system is meant to ignore.
    const SHOULD_ALERT = new Set(["speech"]);
    let correct = 0;
    let total = 0;
    const breakdown = r.rows.map((row) => {
      const shouldAlert = SHOULD_ALERT.has(row.label);
      const right = shouldAlert ? row.predicted_disturbance : row.total - row.predicted_disturbance;
      correct += right;
      total += row.total;
      return {
        label: row.label,
        samples: row.total,
        flagged: row.predicted_disturbance,
        shouldFlag: shouldAlert,
        correct: right,
        accuracy: row.total ? Number(((right / row.total) * 100).toFixed(1)) : null,
      };
    });

    res.json({
      ok: true,
      breakdown,
      totalSamples: total,
      overallAccuracy: total ? Number(((correct / total) * 100).toFixed(1)) : null,
      enoughData: total >= 40,
      // This figure is the classifier scored on the data its thresholds were
      // fitted to. It is a training figure and it flatters itself. Use
      // /api/training-samples/evaluate for a number that can be reported.
      isHeldOut: false,
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// The number that can go in the paper: every sample predicted by thresholds
// fitted without it. See evaluation.js for why the accuracy endpoint above is
// not a substitute.
app.get("/api/training-samples/evaluate", async (req, res) => {
  try {
    requireAdmin(req);
    const folds = Math.min(10, Math.max(2, Number(req.query.folds) || 5));
    const seed = Number(req.query.seed) || undefined;
    const minPrecision = req.query.minPrecision !== undefined
      ? Math.min(1, Math.max(0, Number(req.query.minPrecision)))
      : 1.0;

    const rows = (await db.query(
      `SELECT label, band_ratio, modulation_depth, active_fraction, median_ratio
       FROM training_samples
       WHERE modulation_depth IS NOT NULL AND active_fraction IS NOT NULL
         AND median_ratio IS NOT NULL AND band_ratio IS NOT NULL
       ORDER BY id`
    )).rows;

    const samples = rows.map((r) => ({
      isSpeech: r.label === "speech",
      modulationDepth: Number(r.modulation_depth),
      activeFraction: Number(r.active_fraction),
      medianRatio: Number(r.median_ratio),
      bandRatio: Number(r.band_ratio),
    }));

    const speechCount = samples.filter((s) => s.isSpeech).length;
    const cv = crossValidate(samples, { folds, seed, minPrecision });
    const live = scoreFixedThresholds(samples, SPEECH_THRESHOLDS);

    const interval = cv.ok && cv.pooled.recall !== null
      ? wilsonInterval(cv.pooled.tp, cv.pooled.tp + cv.pooled.fn)
      : null;

    res.json({
      ok: true,
      samples: samples.length,
      speechSamples: speechCount,
      otherSamples: samples.length - speechCount,
      // Held-out: each prediction made by thresholds that never saw that sample.
      crossValidated: cv,
      recallConfidenceInterval: interval,
      // Same samples, thresholds currently deployed. Labelled so it is never
      // mistaken for the held-out figure.
      liveThresholds: { thresholds: SPEECH_THRESHOLDS, onFittingData: live, isHeldOut: false },
      tradeoff: tradeoffCurve(samples),
      // 5-fold needs enough of the minority class for every fold to contain
      // some; below this the interval is too wide to claim anything.
      enoughData: samples.length >= 60 && speechCount >= 20,
      guidance: samples.length >= 60 && speechCount >= 20
        ? "Sample count is adequate for a reportable figure."
        : `Collect more before reporting: have ${samples.length} samples (${speechCount} speech), want 60+ with 20+ speech.`,
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// ============ EMAIL DIAGNOSTICS ============

// Which SMTP settings are present, and which are still placeholders. Reported
// per-field so a misconfiguration says exactly what to fix instead of a bare
// "SMTP not configured".
function smtpDiagnostics() {
  const fields = [
    { key: "EMAIL_SMTP_HOST", value: process.env.EMAIL_SMTP_HOST },
    { key: "EMAIL_SMTP_PORT", value: process.env.EMAIL_SMTP_PORT },
    { key: "EMAIL_SMTP_USER", value: process.env.EMAIL_SMTP_USER },
    { key: "EMAIL_SMTP_PASS", value: process.env.EMAIL_SMTP_PASS },
  ];
  return {
    configured: smtpConfigured,
    from: process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER || null,
    secure: process.env.EMAIL_SMTP_SECURE !== "false",
    fields: fields.map(({ key, value }) => ({
      key,
      // Never echo the value back — only whether it is usable.
      status: !value ? "missing" : isPlaceholderValue(value) ? "placeholder" : "set",
    })),
  };
}

app.get("/api/email/status", async (req, res) => {
  try {
    requireAdmin(req);
    res.json({ ok: true, ...smtpDiagnostics() });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Sends a real message to the signed-in admin so configuration can be verified
// without waiting for a violation or a password reset.
app.post("/api/email/test", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const diagnostics = smtpDiagnostics();
    if (!diagnostics.configured || !emailTransporter) {
      const unset = diagnostics.fields.filter((f) => f.status !== "set").map((f) => f.key);
      return res.status(400).json({
        ok: false,
        error: `SMTP is not configured. Fix these in silencio-backend/.env, then restart: ${unset.join(", ")}`,
        diagnostics,
      });
    }

    const to = admin.email;
    if (!to) return res.status(400).json({ ok: false, error: "Your account has no email address" });

    await emailTransporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER,
      to,
      subject: "Silencio email test",
      text: "Email delivery is working.\n\n" +
            "This confirms Silencio can send password reset links and noise violation alerts.\n" +
            `Sent from ${process.env.EMAIL_SMTP_HOST} at ${new Date().toISOString()}.`,
    });

    await recordAdminAction(admin.email || "Admin", "Sent test email", `Test email delivered to ${to}`);
    res.json({ ok: true, sentTo: to });
  } catch (e) {
    // Surface the SMTP provider's own message — it is usually the actual fix
    // ("Invalid login", "Username and Password not accepted", etc.).
    res.status(errorStatus(e) === 500 ? 502 : errorStatus(e)).json({
      ok: false,
      error: `Send failed: ${e.message}`,
    });
  }
});

// ============ STAFF ACTIONS: SNOOZE + MANUAL INCIDENTS ============

const MAX_SNOOZE_MINUTES = 240;

// Resolve the acting user's display name once, for attribution on records.
async function actorName(claims) {
  try {
    const u = await db.query(`SELECT full_name FROM users WHERE id = $1`, [claims.id]);
    if (u.rows[0]?.full_name) return u.rows[0].full_name;
  } catch { /* fall through */ }
  return claims.email || "Staff";
}

// Silence one table for a known event. Readings keep flowing (the level still
// shows on the console and the device stays "online"); only alerting stops.
app.post("/api/devices/:nodeId/snooze", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const nodeId = String(req.params.nodeId || "").trim();
    const minutes = Math.round(Number(req.body?.minutes));
    const reason = String(req.body?.reason || "").trim().slice(0, 200);

    if (!nodeId) return res.status(400).json({ ok: false, error: "Missing node ID" });
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_SNOOZE_MINUTES) {
      return res.status(400).json({ ok: false, error: `Snooze must be between 1 and ${MAX_SNOOZE_MINUTES} minutes` });
    }
    // A snooze with no reason is indistinguishable from switching off detection,
    // and the reason is what makes it reviewable afterwards.
    if (!reason) return res.status(400).json({ ok: false, error: "Give a reason for the snooze" });

    const device = await db.query(`SELECT building_id, table_name FROM devices WHERE node_id = $1`, [nodeId]);
    if (device.rows.length === 0) return res.status(404).json({ ok: false, error: "Device not found" });
    requireBuildingAccess(claims, device.rows[0].building_id);

    const who = await actorName(claims);
    const updated = await db.query(
      `UPDATE devices
       SET snoozed_until = NOW() + ($2 * INTERVAL '1 minute'),
           snooze_reason = $3,
           snoozed_by = $4
       WHERE node_id = $1
       RETURNING node_id, table_name, snoozed_until, snooze_reason, snoozed_by`,
      [nodeId, minutes, reason, who]
    );

    await recordAdminAction(who, "Snoozed table alerts",
      `${device.rows[0].table_name} (${nodeId}) snoozed ${minutes} min — "${reason}"`);
    res.json({ ok: true, snooze: updated.rows[0] });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.delete("/api/devices/:nodeId/snooze", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const nodeId = String(req.params.nodeId || "").trim();
    const device = await db.query(`SELECT building_id, table_name FROM devices WHERE node_id = $1`, [nodeId]);
    if (device.rows.length === 0) return res.status(404).json({ ok: false, error: "Device not found" });
    requireBuildingAccess(claims, device.rows[0].building_id);

    await db.query(
      `UPDATE devices SET snoozed_until = NULL, snooze_reason = NULL, snoozed_by = NULL WHERE node_id = $1`,
      [nodeId]
    );
    const who = await actorName(claims);
    await recordAdminAction(who, "Resumed table alerts", `${device.rows[0].table_name} (${nodeId}) alerts resumed`);
    res.json({ ok: true });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

const INCIDENT_SOURCES = ["staff_observation", "student_complaint", "other"];
const INCIDENT_SEVERITIES = ["low", "medium", "high"];

app.get("/api/incidents", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const allowed = visibleBuildingIds(claims);
    if (allowed !== null && allowed.length === 0) return res.json({ ok: true, incidents: [] });

    const requested = String(req.query.buildingId || "").trim();
    let buildingId = allowed === null ? (requested || null) : allowed[0];
    if (allowed !== null && requested) requireBuildingAccess(claims, requested);

    const r = await db.query(
      `SELECT id, building_id, node_id, location, source, severity, outcome,
              description, reported_by, created_at
       FROM manual_incidents
       ${buildingId ? "WHERE building_id = $1" : ""}
       ORDER BY created_at DESC
       LIMIT 100`,
      buildingId ? [buildingId] : []
    );

    res.json({
      ok: true,
      incidents: r.rows.map((row) => ({
        id: String(row.id),
        buildingId: row.building_id,
        nodeId: row.node_id,
        location: row.location,
        source: row.source,
        severity: row.severity,
        outcome: row.outcome,
        outcomeLabel: VIOLATION_OUTCOMES.find((o) => o.id === row.outcome)?.label || null,
        description: row.description,
        reportedBy: row.reported_by,
        at: row.created_at,
      })),
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.post("/api/incidents", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const body = req.body || {};
    const buildingId = String(body.building_id || "").trim();
    const location = String(body.location || "").trim().slice(0, 120);
    const description = String(body.description || "").trim().slice(0, 1000);
    const source = INCIDENT_SOURCES.includes(body.source) ? body.source : "staff_observation";
    const severity = INCIDENT_SEVERITIES.includes(body.severity) ? body.severity : "medium";
    const outcome = body.outcome && isValidOutcome(body.outcome) ? body.outcome : null;
    const nodeId = body.node_id ? String(body.node_id).trim() : null;

    if (!buildingId) return res.status(400).json({ ok: false, error: "Missing building" });
    requireBuildingAccess(claims, buildingId);
    if (!location) return res.status(400).json({ ok: false, error: "Where did this happen?" });
    if (!description) return res.status(400).json({ ok: false, error: "Describe what happened" });

    const who = await actorName(claims);
    const r = await db.query(
      `INSERT INTO manual_incidents
        (building_id, node_id, location, source, severity, outcome, description, reported_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, created_at`,
      [buildingId, nodeId, location, source, severity, outcome, description, who]
    );

    await recordAdminAction(who, "Logged manual incident",
      `${location} (${buildingId}) — ${severity} — "${description.slice(0, 120)}"`);
    res.json({ ok: true, incident: { id: String(r.rows[0].id), at: r.rows[0].created_at } });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// ============ SENSOR CALIBRATION MANAGEMENT ============

app.get("/api/calibrations", async (req, res) => {
  try {
    requireAdmin(req);
    const r = await db.query(`
      SELECT c.node_id, c.building_id, c.table_name, c.gain,
             c.calibration_offset AS offset, c.min_dba, c.max_dba, c.formula, c.updated_at
      FROM noise_sensor_calibrations c
      ORDER BY c.node_id`);
    res.json({ ok: true, calibrations: r.rows });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : e.message === "No token provided" ? 401 : 500).json({ ok: false, error: e.message });
  }
});

app.put("/api/calibrations/:nodeId", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const nodeId = String(req.params.nodeId || "").trim();
    if (!nodeId) {
      return res.status(400).json({ ok: false, error: "Missing node ID" });
    }

    const body = req.body || {};
    const gain = Number(body.gain ?? 1);
    const calibrationOffset = Number(body.calibration_offset ?? 40);
    const minDba = Math.round(Number(body.min_dba ?? 30));
    const maxDba = Math.round(Number(body.max_dba ?? 110));
    if (!Number.isFinite(gain) || gain <= 0) {
      return res.status(400).json({ ok: false, error: "gain must be a positive number" });
    }
    if (!Number.isFinite(calibrationOffset)) {
      return res.status(400).json({ ok: false, error: "calibration_offset must be a number" });
    }
    if (!Number.isFinite(minDba) || !Number.isFinite(maxDba) || minDba >= maxDba) {
      return res.status(400).json({ ok: false, error: "min_dba must be less than max_dba" });
    }

    const deviceRow = await db.query(
      `SELECT building_id, table_name FROM devices WHERE node_id = $1`,
      [nodeId]
    );
    const buildingId = body.building_id ?? deviceRow.rows[0]?.building_id ?? null;
    const tableName = body.table_name ?? deviceRow.rows[0]?.table_name ?? null;

    const r = await db.query(
      `INSERT INTO noise_sensor_calibrations
        (node_id, building_id, table_name, gain, calibration_offset, min_dba, max_dba, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (node_id) DO UPDATE SET
         gain = EXCLUDED.gain,
         calibration_offset = EXCLUDED.calibration_offset,
         min_dba = EXCLUDED.min_dba,
         max_dba = EXCLUDED.max_dba,
         updated_at = NOW()
       RETURNING node_id, building_id, table_name, gain, calibration_offset, min_dba, max_dba, updated_at`,
      [nodeId, buildingId, tableName, gain, calibrationOffset, minDba, maxDba]
    );

    await recordAdminAction(
      admin.full_name || admin.email || "Admin",
      "Updated sensor calibration",
      `Calibration for ${nodeId}: gain=${gain}, offset=${calibrationOffset}, range ${minDba}-${maxDba} dBA`
    );
    res.json({ ok: true, calibration: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : e.message === "No token provided" ? 401 : 500).json({ ok: false, error: e.message });
  }
});

// ============ ADMIN-ONLY USER MANAGEMENT ============

// Verify the caller is a Library Admin. Throws if not.
function requireAdmin(req) {
  const claims = requireAuth(req);
  if (claims.role !== "Library Admin") {
    const err = new Error("Forbidden: Library Admin only");
    err.code = "FORBIDDEN";
    throw err;
  }
  return claims;
}

// List all users
app.get("/api/users", async (req, res) => {
  try {
    requireAdmin(req);
    const r = await db.query(
      `SELECT id, full_name, email, role, building_id, is_active, created_at, admin_requested
       FROM users ORDER BY admin_requested DESC, created_at DESC`
    );
    res.json({ ok: true, users: r.rows });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Create a new user (admin-created, not self-signup)
app.post("/api/users", async (req, res) => {
  try {
    requireAdmin(req);
    const { full_name, email, password, role, building_id } = req.body;
    if (!full_name || !email || !password) {
      return res.status(400).json({ ok: false, error: "Missing required fields" });
    }
    if (String(full_name).length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ ok: false, error: "Enter a name (max 120 characters) and a valid email address" });
    }
    if (!STRONG_PASSWORD(password)) {
      return res.status(400).json({ ok: false, error: PASSWORD_RULE_MESSAGE });
    }
    const safeBuilding = building_id || "B1";
    const { hashPassword } = await import("./auth.js");
    const password_hash = await hashPassword(password);
    const safeRole = role === "Library Admin" ? "Library Admin" : "Staff";
    const r = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, building_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, email, role, building_id, is_active, created_at`,
      [full_name, email, password_hash, safeRole, safeBuilding]
    );
    await recordAdminAction(full_name || email, "Created user", `User ${full_name} (${email}) created as ${safeRole} in ${safeBuilding}`);
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "An account with this email already exists" });
    }
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// List all devices
app.get("/api/devices", async (req, res) => {
  try {
    requireAdmin(req);
    // Reading count makes it obvious at a glance which units are actually
    // installed and reporting versus registered but never heard from.
    const r = await db.query(
      `SELECT d.id, d.node_id, d.table_name, d.zone, d.building_id, d.battery,
              d.online, d.disabled, d.last_seen, d.created_at,
              d.floor_id, d.created_by, d.notes, d.power_on_at, d.battery_mv, d.battery_at,
              (d.battery_at > NOW() - INTERVAL '10 minutes') AS battery_fresh,
              EXTRACT(EPOCH FROM (CASE WHEN d.online THEN NOW() ELSE d.last_seen END)
                                 - d.power_on_at)::int AS run_seconds,
              (SELECT r.seconds FROM device_power_runs r WHERE r.node_id = d.node_id
               ORDER BY r.ended_at DESC LIMIT 1) AS last_run_seconds,
              -- Health over the last 5 minutes, for units nobody can plug a
              -- laptop into: how many readings arrived, and whether the mic
              -- varies at all (a stuck or unpowered mic barely moves; see
              -- tools/sensor-check.mjs, same threshold).
              (SELECT COUNT(*)::int FROM noise_readings h
               WHERE h.node_id = d.node_id AND h.created_at > NOW() - INTERVAL '5 minutes') AS readings_5m,
              (SELECT ROUND(STDDEV(h.raw_adc)::numeric, 1) FROM noise_readings h
               WHERE h.node_id = d.node_id AND h.created_at > NOW() - INTERVAL '5 minutes') AS raw_sd_5m,
              f.name AS floor_name, f.level AS floor_level,
              COUNT(n.id)::int AS readings
       FROM devices d
       LEFT JOIN floors f ON f.id = d.floor_id
       LEFT JOIN noise_readings n ON n.node_id = d.node_id
       GROUP BY d.id, d.node_id, d.table_name, d.zone, d.building_id, d.battery,
                d.online, d.disabled, d.last_seen, d.created_at,
                d.floor_id, d.created_by, d.notes, d.power_on_at, d.battery_mv, d.battery_at,
                f.name, f.level
       ORDER BY d.created_at DESC`
    );
    res.json({ ok: true, devices: r.rows });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Create a new device
// Node ids follow ND-<building>-<nn>, matching what is flashed into the
// firmware. Generating it removes a step where a typo produces a device the
// hardware can never match, and two tables sharing an id look like one table
// teleporting.
async function nextNodeId(buildingId) {
  const prefix = `ND-${buildingId}-`;
  const r = await db.query(
    `SELECT node_id FROM devices WHERE node_id LIKE $1`, [`${prefix}%`]);
  let highest = 0;
  for (const row of r.rows) {
    const m = String(row.node_id).slice(prefix.length).match(/^(\d+)$/);
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `${prefix}${String(highest + 1).padStart(2, "0")}`;
}

app.get("/api/devices/next-id", async (req, res) => {
  try {
    requireAdmin(req);
    const buildingId = String(req.query.building_id || "B1").trim();
    res.json({ ok: true, node_id: await nextNodeId(buildingId) });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.post("/api/devices", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const { table_name, zone, building_id, battery, disabled, floor_id, notes } = req.body;
    if (!table_name || !zone) {
      return res.status(400).json({ ok: false, error: "Table name and zone are required" });
    }
    const safeBuilding = building_id || "B1";
    // Accept a supplied id so an existing unit can be registered by its real
    // id, but generate one when the field is left empty.
    const node_id = String(req.body?.node_id || "").trim() || await nextNodeId(safeBuilding);
    const safeBattery = Number.isFinite(Number(battery)) ? Math.max(0, Math.min(100, Number(battery))) : 100;
    const safeDisabled = !!disabled;
    // A device that was registered a second ago has never reported anything, so
    // it starts offline with no last_seen. This used to insert online = TRUE and
    // last_seen = NOW(), which showed a green "Online" dot and a fresh timestamp
    // for hardware that might not even be plugged in yet — and made a wiring
    // fault look like a working sensor gone briefly quiet.
    const r = await db.query(
      `INSERT INTO devices (node_id, table_name, zone, building_id, battery, online, disabled,
                            last_seen, floor_id, created_by, notes)
       VALUES ($1, $2, $3, $4, $5, FALSE, $6, NULL, $7, $8, $9)
       RETURNING id, node_id, table_name, zone, building_id, battery, online, disabled,
                 last_seen, created_at, floor_id, created_by, notes`,
      [node_id, table_name, zone, safeBuilding, safeBattery, safeDisabled,
       floor_id ? Number(floor_id) : null,
       admin.full_name || admin.email || "Admin",
       String(notes || "").trim() || null]
    );
    await db.query(
      `INSERT INTO noise_sensor_calibrations (node_id, building_id, table_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (node_id) DO NOTHING`,
      [node_id, safeBuilding, table_name]
    );
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Created device", `Device ${node_id} (${table_name}) added to ${safeBuilding} in zone ${zone}`);
    res.json({ ok: true, device: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "A device with this node ID already exists" });
    }
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Update a device
// A PATCH has to patch. This used to demand node_id, table_name and zone on
// every call and then write every other column unconditionally, so any caller
// sending a partial body silently destroyed the fields it left out: floor_id
// became NULL and battery was reset to 100. The dashboard's own enable/disable
// toggle sends five fields and none of those, so flipping a device off and on
// erased which floor it stood on. Only the fields actually present are written.
app.patch("/api/devices/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ ok: false, error: "Invalid device id" });
    }

    const existing = (await db.query(`SELECT * FROM devices WHERE id = $1`, [id])).rows[0];
    if (!existing) {
      return res.status(404).json({ ok: false, error: "Device not found" });
    }

    const body = req.body ?? {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const sets = [];
    const values = [];
    const changed = [];
    const set = (column, value) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
      changed.push(column);
    };

    // The fields that identify the device. Present means "change this"; an
    // empty one is a mistake rather than an intent to blank it out.
    for (const field of ["node_id", "table_name", "zone"]) {
      if (!has(field)) continue;
      const value = String(body[field] ?? "").trim();
      if (!value) {
        return res.status(400).json({ ok: false, error: `${field} cannot be empty` });
      }
      set(field, value);
    }

    if (has("building_id")) {
      const buildingId = String(body.building_id || "").trim();
      const known = await db.query(`SELECT id FROM buildings WHERE id = $1`, [buildingId]);
      if (known.rowCount === 0) {
        return res.status(400).json({ ok: false, error: "Unknown building" });
      }
      set("building_id", buildingId);
    }

    if (has("battery")) {
      const battery = Number(body.battery);
      if (!Number.isFinite(battery)) {
        return res.status(400).json({ ok: false, error: "battery must be a number" });
      }
      set("battery", Math.max(0, Math.min(100, battery)));
    }

    if (has("notes")) {
      set("notes", String(body.notes ?? "").trim() || null);
    }

    // A floor has to belong to the building the device ends up in, or a table
    // gets assigned to a floor plan it can never appear on.
    if (has("floor_id")) {
      const raw = body.floor_id;
      if (raw === null || raw === undefined || raw === "") {
        set("floor_id", null);
      } else {
        const floorId = Number(raw);
        const targetBuilding = has("building_id")
          ? String(body.building_id).trim()
          : existing.building_id;
        const floor = await db.query(
          `SELECT id FROM floors WHERE id = $1 AND building_id = $2`,
          [floorId, targetBuilding]
        );
        if (floor.rowCount === 0) {
          return res.status(400).json({ ok: false, error: "That floor does not belong to this building" });
        }
        set("floor_id", floorId);
      }
    }

    // `online` and `last_seen` are facts the hardware reports, not settings an
    // administrator supplies, so this accepts neither from the client. It used
    // to set `last_seen = NOW()` on every edit, which made a sensor that had
    // been dead for days look like it had just checked in. The only status this
    // endpoint may set is `online = FALSE` when the device is disabled, because
    // a device taken out of service is not reporting by definition. Coming back
    // online is something it must earn by sending a reading.
    if (has("disabled")) {
      const disabled = !!body.disabled;
      set("disabled", disabled);
      if (disabled) sets.push("online = FALSE");
    }

    if (sets.length === 0) {
      return res.status(400).json({ ok: false, error: "Nothing to update" });
    }

    values.push(id);
    const r = await db.query(
      `UPDATE devices
       SET ${sets.join(", ")}
       WHERE id = $${values.length}
       RETURNING id, node_id, table_name, zone, building_id, battery, online, disabled,
                 last_seen, created_at, floor_id, created_by, notes`,
      values
    );

    const device = r.rows[0];
    await recordAdminAction(
      admin.full_name || admin.email || "Admin",
      "Updated device",
      `Device ${device.node_id} (${device.table_name}) in ${device.building_id}: changed ${changed.join(", ")}`
    );
    res.json({ ok: true, device });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "A device with this node ID already exists" });
    }
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Delete a device
app.delete("/api/devices/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    const r = await db.query(
      `DELETE FROM devices WHERE id = $1 RETURNING id, node_id, table_name, building_id, zone`,
      [id]
    );

    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Device not found" });
    }

    const device = r.rows[0];
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Deleted device", `Deleted device ${device.node_id} (${device.table_name}) in ${device.building_id} zone ${device.zone}`);
    res.json({ ok: true, device: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Update a user's role
// Update a user's role
app.patch("/api/users/:id/role", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const { role } = req.body;
    const targetId = parseInt(req.params.id);
    if (admin.id === targetId) {
      return res.status(400).json({ ok: false, error: "You cannot change your own role" });
    }
    const safeRole = role === "Library Admin" ? "Library Admin" : "Staff";
    const r = await db.query(
      `UPDATE users SET role = $1, admin_requested = FALSE WHERE id = $2
       RETURNING id, full_name, email, role, is_active, admin_requested`,
      [safeRole, targetId]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    await endSessions(targetId);
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Updated user role", `Changed role for ${r.rows[0].full_name} (${r.rows[0].email}) to ${safeRole}`);
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Decline a pending Library Admin request. The account stays as Staff.
app.delete("/api/users/:id/admin-request", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const r = await db.query(
      `UPDATE users SET admin_requested = FALSE WHERE id = $1
       RETURNING id, full_name, email, role, is_active, admin_requested`,
      [parseInt(req.params.id)]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Declined admin request", `Declined Library Admin request from ${r.rows[0].full_name} (${r.rows[0].email}); account stays Staff`);
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Move a user to a different building.
//
// A building could be chosen when the account was created and never afterwards,
// so an account assigned to the wrong one had to be deleted and recreated —
// losing the alerts they had handled and the incidents they had logged. For a
// staff account the building decides what they can see at all, so this was the
// difference between a working account and a useless one.
app.patch("/api/users/:id/building", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const targetId = parseInt(req.params.id);
    const building_id = String(req.body?.building_id || "").trim();
    if (!building_id) {
      return res.status(400).json({ ok: false, error: "Choose a building" });
    }
    const exists = await db.query(`SELECT id, name FROM buildings WHERE id = $1`, [building_id]);
    if (!exists.rowCount) {
      return res.status(400).json({ ok: false, error: "That building does not exist" });
    }
    const r = await db.query(
      `UPDATE users SET building_id = $1 WHERE id = $2
       RETURNING id, full_name, email, role, is_active, building_id`,
      [building_id, targetId]
    );
    if (!r.rowCount) return res.status(404).json({ ok: false, error: "User not found" });
    // Their token still names the old building; end it so the move takes
    // effect now rather than when they next happen to sign in.
    await endSessions(targetId);

    await recordAdminAction(
      admin.full_name || admin.email || "Admin",
      "Moved user to another building",
      `${r.rows[0].full_name} (${r.rows[0].email}) -> ${exists.rows[0].name}`
    );
    // A staff member's existing session carries the old building in its token,
    // so their view does not change until they sign in again.
    res.json({
      ok: true,
      user: r.rows[0],
      note: r.rows[0].role === "Staff"
        ? "They will see the new building the next time they sign in."
        : null,
    });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Enable / disable a user
app.patch("/api/users/:id/active", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const { is_active } = req.body;
    const targetId = parseInt(req.params.id);
    if (admin.id === targetId) {
      return res.status(400).json({ ok: false, error: "You cannot disable your own account" });
    }
    const r = await db.query(
      `UPDATE users SET is_active = $1 WHERE id = $2
       RETURNING id, full_name, email, role, is_active`,
      [!!is_active, targetId]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    if (r.rows[0].is_active) sessionCutoff.delete(String(targetId));
    await endSessions(targetId, { disabled: !r.rows[0].is_active });
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Toggled user status", `${r.rows[0].full_name} (${r.rows[0].email}) ${r.rows[0].is_active ? 'enabled' : 'disabled'}`);
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Delete a user account
app.delete("/api/users/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const targetId = parseInt(req.params.id);
    if (admin.id === targetId) {
      return res.status(400).json({ ok: false, error: "You cannot delete your own account" });
    }
    const r = await db.query(
      `DELETE FROM users WHERE id = $1 RETURNING id, full_name, email, role`,
      [targetId]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    sessionCutoff.set(String(targetId), Infinity); // row is gone; block its tokens in memory
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Deleted user", `Deleted user ${r.rows[0].full_name} (${r.rows[0].email})`);
    res.json({ ok: true });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Dashboard data endpoints. Live noise data identifies real tables in a real
// building, so these need a session like everything else.
app.get("/api/buildings", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const all = await listBuildings();
    const allowed = visibleBuildingIds(claims);
    const buildings = allowed === null
      ? all
      : all.filter((b) => allowed.includes(String(b.id)));
    res.json({ ok: true, buildings });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// ============ BUILDINGS AND FLOORS ============
//
// Buildings used to be three rows seeded by schema.sql with no way to add,
// rename or remove one, and floors did not exist at all — a table's location
// was a free-text "zone" that nothing validated.

app.post("/api/buildings", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const id = String(req.body?.id || "").trim().toUpperCase();
    const name = String(req.body?.name || "").trim();
    const code = String(req.body?.code || "").trim();
    if (!id || !name) {
      return res.status(400).json({ ok: false, error: "Building id and name are required" });
    }
    if (!/^[A-Z0-9-]{1,20}$/.test(id)) {
      return res.status(400).json({ ok: false, error: "Building id may use letters, numbers and dashes only" });
    }
    const r = await db.query(
      `INSERT INTO buildings (id, name, code) VALUES ($1, $2, $3)
       RETURNING id, name, code`,
      [id, name, code || name]
    );
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Created building", `${name} (${id})`);
    res.json({ ok: true, building: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "A building with this id already exists" });
    }
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.patch("/api/buildings/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const name = String(req.body?.name || "").trim();
    const code = String(req.body?.code || "").trim();
    if (!name) return res.status(400).json({ ok: false, error: "Name is required" });
    const r = await db.query(
      `UPDATE buildings SET name = $1, code = $2 WHERE id = $3 RETURNING id, name, code`,
      [name, code || name, req.params.id]
    );
    if (!r.rowCount) return res.status(404).json({ ok: false, error: "Building not found" });
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Updated building", `${name} (${req.params.id})`);
    res.json({ ok: true, building: r.rows[0] });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.delete("/api/buildings/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    // Refuse while devices still reference it. Deleting would orphan their
    // readings and violations, which are the records this system exists to keep.
    const inUse = await db.query(
      `SELECT COUNT(*)::int c FROM devices WHERE building_id = $1`, [req.params.id]);
    if (inUse.rows[0].c > 0) {
      return res.status(409).json({
        ok: false,
        error: `${inUse.rows[0].c} device(s) are still assigned to this building. Move or delete them first.`,
      });
    }
    const r = await db.query(`DELETE FROM buildings WHERE id = $1 RETURNING id, name`, [req.params.id]);
    if (!r.rowCount) return res.status(404).json({ ok: false, error: "Building not found" });
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Deleted building", `${r.rows[0].name} (${r.rows[0].id})`);
    res.json({ ok: true });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.get("/api/floors", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const allowed = visibleBuildingIds(claims);
    const r = await db.query(
      `SELECT f.id, f.building_id, f.name, f.level,
              (SELECT COUNT(*)::int FROM devices d WHERE d.floor_id = f.id) AS devices
       FROM floors f
       ${allowed === null ? "" : "WHERE f.building_id = ANY($1)"}
       ORDER BY f.building_id, f.level, f.name`,
      allowed === null ? [] : [allowed]
    );
    res.json({ ok: true, floors: r.rows });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.post("/api/floors", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const building_id = String(req.body?.building_id || "").trim();
    const name = String(req.body?.name || "").trim();
    const level = Number.isFinite(Number(req.body?.level)) ? Math.round(Number(req.body.level)) : 1;
    if (!building_id || !name) {
      return res.status(400).json({ ok: false, error: "Building and floor name are required" });
    }
    const r = await db.query(
      `INSERT INTO floors (building_id, name, level) VALUES ($1, $2, $3)
       RETURNING id, building_id, name, level`,
      [building_id, name, level]
    );
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Created floor", `${name} in ${building_id}`);
    res.json({ ok: true, floor: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ ok: false, error: "That floor already exists in this building" });
    if (e.code === "23503") return res.status(400).json({ ok: false, error: "That building does not exist" });
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.patch("/api/floors/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const name = String(req.body?.name || "").trim();
    const level = Number.isFinite(Number(req.body?.level)) ? Math.round(Number(req.body.level)) : null;
    if (!name) return res.status(400).json({ ok: false, error: "Name is required" });
    const r = await db.query(
      `UPDATE floors SET name = $1, level = COALESCE($2, level) WHERE id = $3
       RETURNING id, building_id, name, level`,
      [name, level, Number(req.params.id)]
    );
    if (!r.rowCount) return res.status(404).json({ ok: false, error: "Floor not found" });
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Updated floor", `${name} in ${r.rows[0].building_id}`);
    res.json({ ok: true, floor: r.rows[0] });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.delete("/api/floors/:id", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    // Devices keep working; they simply lose the floor assignment (ON DELETE
    // SET NULL). Say how many so it is not a surprise.
    const assigned = await db.query(
      `SELECT COUNT(*)::int c FROM devices WHERE floor_id = $1`, [Number(req.params.id)]);
    const r = await db.query(`DELETE FROM floors WHERE id = $1 RETURNING name, building_id`, [Number(req.params.id)]);
    if (!r.rowCount) return res.status(404).json({ ok: false, error: "Floor not found" });
    await recordAdminAction(admin.full_name || admin.email || "Admin", "Deleted floor",
      `${r.rows[0].name} in ${r.rows[0].building_id}; ${assigned.rows[0].c} device(s) unassigned`);
    res.json({ ok: true, unassignedDevices: assigned.rows[0].c });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Registered before "/:buildingId" — Express matches in order, and the
// parameterised route would otherwise swallow "summaries" and 404.
app.get("/api/dashboard/summaries", async (req, res) => {
  try {
    // Cross-building comparison is an oversight view, so admins only.
    requireAdmin(req);
    const buildings = await listBuildings();
    const summaries = [];

    for (const building of buildings) {
      const data = await getDashboardData(building.id);
      if (!data) continue;
      const reporting = (data.nodes || []).filter((node) => Number.isFinite(node.dba));
      const maxDba = reporting.reduce((max, node) => Math.max(max, node.dba), 0);
      const avgDba = reporting.length
        ? reporting.reduce((sum, node) => sum + node.dba, 0) / reporting.length
        : null;

      summaries.push({
        id: building.id,
        name: data.building?.name || building.name,
        maxDba: reporting.length ? maxDba : null,
        avgDba,
        nodeCount: (data.nodes || []).length,
        reportingCount: reporting.length,
        timeWeightedAverage: data.analytics?.timeWeightedAverage ?? null,
      });
    }

    res.json({ ok: true, summaries });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

app.get("/api/dashboard/:buildingId", async (req, res) => {
  try {
    const claims = requireAuth(req);
    requireBuildingAccess(claims, req.params.buildingId);
    const data = await getDashboardData(req.params.buildingId);
    if (!data) {
      return res.status(404).json({ ok: false, error: "Building not found" });
    }
    res.json({ ok: true, ...data });
  } catch (e) {
    res.status(errorStatus(e)).json({ ok: false, error: e.message });
  }
});

// Catch any unknown routes and return JSON instead of Express HTML.
app.use((req, res) => {
  res.status(404).json({ ok: false, error: "Endpoint not found" });
});

// Global error handler for JSON-friendly errors.
app.use((err, req, res, next) => {
  console.error("Unhandled server error:", err);
  const status = err.status || 500;
  res.status(status).json({ ok: false, error: err.message || "Internal server error" });
});

const PORT = process.env.PORT || 4000;
// The name the devices resolve. Must match SERVER_HOST in the firmware secrets.
// "off" disables it. In the cloud it is off automatically: mDNS is link-local,
// so nothing outside the host's own network could ever hear it.
const MDNS_HOSTNAME = process.env.MDNS_HOSTNAME || "silencio";
const MDNS_ENABLED =
  MDNS_HOSTNAME.toLowerCase() !== "off" && !process.env.RAILWAY_ENVIRONMENT_NAME;

if (!process.env.JWT_SECRET) {
  console.error("JWT_SECRET is not set. Every token would be signed with `undefined` — refusing to start.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Refusing to start without a database.");
  process.exit(1);
}

await ensureSettingsSchema();
await ensureNoisePipelineSchema();
await loadSessionCutoffs();
startOfflineDeviceSweep();
startEscalationSweep();
startBaselineSweep();
if (smtpConfigured) {
  console.log(`Email active: sending as ${process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER} via ${process.env.EMAIL_SMTP_HOST}`);
} else {
  const unset = smtpDiagnostics().fields.filter((f) => f.status !== "set");
  console.warn("Email is OFF — password resets and violation alerts will not send.");
  for (const f of unset) {
    console.warn(`  ${f.key}: ${f.status === "missing" ? "not set" : "still a placeholder"}`);
  }
  console.warn("  Fix these in silencio-backend/.env and restart. Verify with Settings -> Send test email.");
}
if (INGEST_API_KEY) {
  console.log("Device ingest is key-protected (INGEST_API_KEY set).");
} else {
  console.warn("INGEST_API_KEY is not set. /api/noise/readings accepts unauthenticated posts from anyone on the network.");
}
app.listen(PORT, "0.0.0.0", async () => {
  console.log(`Silencio backend running on port ${PORT}`);
  console.log(CORS_ORIGINS.length
    ? `CORS: dashboard origins allowed: ${CORS_ORIGINS.join(", ")}`
    : "CORS: CORS_ORIGINS not set - any origin may call the API (fine for local development).");
  if (!MDNS_ENABLED) {
    console.log("mDNS: off (cloud or MDNS_HOSTNAME=off). Devices reach this server by its public URL.");
    return;
  }
  // Let the devices find us by name. Without this they carry a hardcoded IP
  // that goes stale every time DHCP hands out a different lease.
  try {
    const mdns = await startMdnsResponder({ hostname: MDNS_HOSTNAME, port: PORT });
    if (mdns.ok) {
      console.log(`Devices should be configured with host "${mdns.fqdn}" — no reflash needed when this PC's IP changes.`);
    }
  } catch (e) {
    console.warn(`mDNS: could not start (${e.message}). Devices must use a fixed IP.`);
  }
});
