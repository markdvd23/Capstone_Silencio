-- PostgreSQL schema for the Silencio backend.
--
-- This is the bootstrap only. server.js runs ensureSettingsSchema() and
-- ensureNoisePipelineSchema() on every boot, which add the noise-pipeline
-- tables (noise_readings, noise_violations, noise_sensor_calibrations,
-- notification_log) and the extra settings/devices columns. Keep the shared
-- definitions here in step with those migrations.

CREATE TABLE IF NOT EXISTS buildings (
  id VARCHAR(20) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  code VARCHAR(50) NOT NULL
);

INSERT INTO buildings (id, name, code) VALUES
  ('B1', 'Building 1 Library', 'Bldg 1'),
  ('B8', 'Building 8 Library', 'Bldg 8'),
  ('B9', 'Building 9 SHS Library', 'Bldg 9')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'Staff',
  building_id VARCHAR(20) NOT NULL DEFAULT 'B1',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS building_id VARCHAR(20) NOT NULL DEFAULT 'B1';

UPDATE users
SET building_id = COALESCE(building_id, 'B1');

CREATE TABLE IF NOT EXISTS user_mfa (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  user_email VARCHAR(255) NOT NULL,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  success BOOLEAN NOT NULL,
  ip_address VARCHAR(120),
  user_agent TEXT,
  mfa_required BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_alerts (
  id BIGSERIAL PRIMARY KEY,
  alert_type VARCHAR(60) NOT NULL,
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  title VARCHAR(180) NOT NULL,
  details TEXT NOT NULL,
  user_email VARCHAR(255),
  ip_address VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS devices (
  id BIGSERIAL PRIMARY KEY,
  node_id VARCHAR(50) NOT NULL UNIQUE,
  table_name VARCHAR(20) NOT NULL,
  zone VARCHAR(120) NOT NULL,
  building_id VARCHAR(20) NOT NULL DEFAULT 'B1',
  battery INTEGER NOT NULL DEFAULT 100 CHECK (battery >= 0 AND battery <= 100),
  online BOOLEAN NOT NULL DEFAULT TRUE,
  -- NULL means "has never reported". Forcing NOT NULL DEFAULT NOW() meant a
  -- device registered a moment ago carried a timestamp saying it had just been
  -- heard from, so a sensor that was never plugged in was indistinguishable
  -- from one that went quiet a second ago.
  last_seen TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  id BIGSERIAL PRIMARY KEY,
  threshold INTEGER NOT NULL DEFAULT 43,
  sensitivity INTEGER NOT NULL DEFAULT 600,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings_audit (
  id BIGSERIAL PRIMARY KEY,
  actor VARCHAR(120) NOT NULL,
  action VARCHAR(240) NOT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Keyed by node, not by table: two sensors can share a table name, and the
-- floor map places sensors. server.js applies the same shape at boot.
CREATE TABLE IF NOT EXISTS floor_positions (
  id BIGSERIAL PRIMARY KEY,
  building_id VARCHAR(20) NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  node_id VARCHAR(50) NOT NULL,
  table_name VARCHAR(50) NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  UNIQUE (building_id, node_id)
);

INSERT INTO settings (threshold, sensitivity)
SELECT 43, 600
WHERE NOT EXISTS (SELECT 1 FROM settings);

INSERT INTO settings_audit (actor, action, details)
SELECT 'System', 'Seed settings', 'Default threshold and sensitivity initialized.'
WHERE NOT EXISTS (SELECT 1 FROM settings_audit);

-- No seeded devices.
--
-- This file previously created six placeholder units across all three
-- buildings, complete with invented battery levels. They looked like deployed
-- hardware in the dashboard but had never reported a reading, which made the
-- device count and building coverage misleading.
--
-- Register real units through the admin Devices page (or POST /api/devices) as
-- they are physically installed. A device should exist here only if it exists
-- on a table.

CREATE INDEX IF NOT EXISTS users_created_at_idx ON users (created_at DESC);
CREATE INDEX IF NOT EXISTS devices_building_idx ON devices (building_id);
CREATE INDEX IF NOT EXISTS login_attempts_email_created_idx ON login_attempts (user_email, created_at DESC);
CREATE INDEX IF NOT EXISTS security_alerts_created_idx ON security_alerts (created_at DESC);

INSERT INTO security_alerts (alert_type, severity, title, details, user_email, ip_address)
SELECT 'anomaly', 'medium', 'Suspicious login pattern', 'Multiple failed sign-in attempts were detected for an account within a short period.', 'admin@tip.edu.ph', '127.0.0.1'
WHERE NOT EXISTS (
  SELECT 1 FROM security_alerts
  WHERE alert_type = 'anomaly'
    AND title = 'Suspicious login pattern'
    AND user_email = 'admin@tip.edu.ph'
);