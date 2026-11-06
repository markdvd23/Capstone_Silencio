import Sidebar from "./Sidebar";
import { T } from "../theme/tokens";
import { useDashboardDataOptional } from "../context/DashboardDataContext.jsx";

export function Card({ children, style }) {
  return (
    <div style={{
      background: T.card, borderRadius: 24, padding: 24,
      border: `1px solid ${T.line}`, boxShadow: "0 24px 60px rgba(0,0,0,0.18)", ...style,
    }}>{children}</div>
  );
}

export function SectionTitle({ children, right }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, gap: 12 }}>
      <h3 style={{ fontSize: 18, fontWeight: 700, color: T.ink, fontFamily: "Space Grotesk, sans-serif", letterSpacing: "-0.02em" }}>{children}</h3>
      {right}
    </div>
  );
}

export function TopBar({ title, subtitle, right }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 24 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>{title}</h2>
        {subtitle && (
          <p style={{ margin: "8px 0 0", color: T.inkSoft, fontSize: 14, maxWidth: 640 }}>{subtitle}</p>
        )}
      </div>
      {right}
    </div>
  );
}

// How old a sensor reading may be before the indicator stops calling it live.
// A node posts every ~2 s and the coordinator forwards every ~2 s, so anything
// inside 15 s is the pipeline working normally.
const SENSOR_FRESH_MS = 15000;
const SENSOR_LATE_MS = 60000;

function sensorAge(nodes) {
  const times = (nodes || [])
    .map((n) => (n.readingAt ? new Date(n.readingAt).getTime() : NaN))
    .filter(Number.isFinite);
  return times.length ? Date.now() - Math.max(...times) : null;
}

// Returns a bare duration ("42s", "6m", "7h"). The caller adds "ago" where the
// sentence wants it - baking it in here produced "No sensor data for 7h ago".
function describeAge(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

// Reports whether data is actually arriving.
//
// This used to render new Date() at render time next to a hardcoded green dot,
// so it read "System Live · 14:32" with a fresh clock even when every poll was
// failing. A status indicator that cannot show a bad state is worse than none:
// it invites staff to trust numbers that stopped updating.
export function LiveStatus({ text = "System Live" }) {
  const ctx = useDashboardDataOptional();
  const lastSuccessAt = ctx?.lastSuccessAt ?? null;
  const stale = Boolean(ctx?.stale);

  const stamp = lastSuccessAt
    ? new Date(lastSuccessAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;

  // This used to report when the DASHBOARD last fetched, which is not the same
  // question. A dead coordinator still returns HTTP 200 with old rows, so the
  // indicator stayed green and said "System Live" while the numbers on screen
  // were minutes stale. What "live" should mean here is that sensors are still
  // reporting, so the age of the newest reading is what it now shows.
  const age = sensorAge(ctx?.data?.nodes);

  let label;
  let dot;
  if (!ctx) {
    label = text; dot = T.green;
  } else if (stale) {
    label = stamp ? `Not updating · last ${stamp}` : "Not updating";
    dot = T.red;
  } else if (age === null) {
    label = stamp ? "No sensor data" : "Connecting…";
    dot = stamp ? T.red : T.inkFaint;
  } else if (age <= SENSOR_FRESH_MS) {
    label = `${text} · sensors ${describeAge(age)} ago`;
    dot = T.green;
  } else if (age <= SENSOR_LATE_MS) {
    label = `Sensors quiet · ${describeAge(age)} ago`;
    dot = T.amber;
  } else {
    label = `No sensor data for ${describeAge(age)}`;
    dot = T.red;
  }

  return (
    <div
      title={
        stale ? "The last refresh failed. Figures on screen are older than they look."
          : age !== null && age > SENSOR_FRESH_MS
            ? "The dashboard is reachable, but no node has reported recently. Check the coordinator and the table units."
            : undefined
      }
      style={{
        display: "inline-flex", alignItems: "center", gap: 10, background: T.bg2,
        border: `1px solid ${dot === T.red ? "rgba(255,77,79,.45)"
          : dot === T.amber ? "rgba(255,176,32,.40)" : T.line}`, borderRadius: 16,
        padding: "10px 16px", fontSize: 12,
        color: dot === T.red ? T.red : dot === T.amber ? T.amber : T.inkSoft,
      }}
    >
      <span style={{ width: 10, height: 10, borderRadius: "50%", background: dot, flexShrink: 0 }} />
      {label}
    </div>
  );
}

// Wraps every dashboard page: sidebar on the left, page content on the right.
export default function DashboardLayout({ children, activeAlerts, repeatOffenders }) {
  return (
    <div className="dashboard-shell">
      <Sidebar activeAlerts={activeAlerts} repeatOffenders={repeatOffenders} />
      <main className="dashboard-main">
        {children}
      </main>
    </div>
  );
}
