import { useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout, { LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import ResolveAlertForm from "../components/ResolveAlertForm";
import SnoozeForm from "../components/SnoozeForm";
import LogIncidentForm from "../components/LogIncidentForm";
import { useBuilding } from "../context/BuildingContext";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { T, formatDba, reportingNodes } from "../theme/tokens";
import { fmtTime, fmtDur, fmtLastSeen } from "../lib/format";
import { api } from "../lib/api";

// Each table is judged against its own learned threshold where one exists,
// falling back to the building-wide setting while it is still learning.
function thresholdFor(node, fallback) {
  return Number.isFinite(node.effectiveThreshold) ? node.effectiveThreshold : fallback;
}

function statusOf(node, fallbackThreshold) {
  if (!node.online) return { key: "offline", label: "Offline", color: T.off };
  // A snoozed table still reports, but staff already know why it's loud —
  // showing it as a violation would be the alert fatigue we're trying to avoid.
  if (node.snoozed) return { key: "snoozed", label: "Snoozed", color: T.inkSoft };
  // Online but nothing reported yet — do not call that quiet.
  if (!Number.isFinite(node.dba)) return { key: "pending", label: "No reading", color: T.inkFaint };
  const threshold = thresholdFor(node, fallbackThreshold);
  if (node.dba >= threshold) return { key: "violation", label: "Too loud", color: T.red };
  if (node.dba >= threshold - 5) return { key: "elevated", label: "Elevated", color: T.amber };
  return { key: "quiet", label: "Quiet", color: T.green };
}

function minutesLeft(until) {
  if (!until) return 0;
  return Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 60000));
}

// A short double chime, synthesised rather than shipped as an asset so it works
// offline. Browsers block audio until the user interacts with the page, which
// is why arming it is an explicit button rather than something we do silently.
function useAlertChime() {
  const ctxRef = useRef(null);
  const [armed, setArmed] = useState(false);

  const arm = () => {
    if (armed) { setArmed(false); return; }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      ctxRef.current = ctxRef.current || new Ctx();
      ctxRef.current.resume?.();
      setArmed(true);
    } catch {
      // No audio available — the visual alarm still carries the alert.
    }
  };

  const play = () => {
    const ctx = ctxRef.current;
    if (!armed || !ctx) return;
    try {
      [0, 0.22].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.18);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.2);
      });
    } catch { /* never let a chime break the page */ }
  };

  return { armed, arm, play };
}

export default function StaffHome() {
  const { building } = useBuilding();
  const { dataWithAck, loading, error, ackViolation } = useDashboardData();
  const [ackTarget, setAckTarget] = useState(null);
  const [acking, setAcking] = useState(false);
  const [ackError, setAckError] = useState("");
  const [snoozeTarget, setSnoozeTarget] = useState(null);
  const [snoozing, setSnoozing] = useState(false);
  const [snoozeError, setSnoozeError] = useState("");
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [loggingIncident, setLoggingIncident] = useState(false);
  const [incidentError, setIncidentError] = useState("");
  const chime = useAlertChime();

  const nodes = useMemo(
    // A disabled table is out of service by an admin's decision — showing it
    // as "offline" here reads as a fault to whoever is on duty.
    () => (dataWithAck?.nodes || []).filter((n) => n.building === building?.id && !n.disabled),
    [dataWithAck?.nodes, building?.id]
  );
  const threshold = dataWithAck?.settings?.threshold ?? 43;

  const violations = useMemo(
    () => (dataWithAck?.violations || []).filter((v) => v.building === building?.id),
    [dataWithAck?.violations, building?.id]
  );
  const activeAlerts = useMemo(() => violations.filter((v) => !v.ack), [violations]);

  // One card per table, not one per alert.
  //
  // A conversation that runs for ten minutes raises an alert every couple of
  // minutes, so the list filled with four identical-looking rows for the same
  // table. That buries a second noisy table below the fold and makes the count
  // read as a crowd rather than as one table talking. The question a librarian
  // is asking is "which tables need me", and the answer has one row per table.
  const alertGroups = useMemo(() => {
    const byTable = new Map();
    for (const v of activeAlerts) {
      const key = v.node || v.table;
      if (!byTable.has(key)) {
        byTable.set(key, { key, table: v.table, zone: v.zone, alerts: [] });
      }
      byTable.get(key).alerts.push(v);
    }
    return [...byTable.values()]
      .map((g) => ({
        ...g,
        // The loudest moment is what someone should be told about; the newest
        // is how long it has been going on.
        peakDba: Math.max(...g.alerts.map((a) => Number(a.dba) || 0)),
        newest: Math.min(...g.alerts.map((a) => Number(a.ago) || 0)),
        oldest: Math.max(...g.alerts.map((a) => Number(a.ago) || 0)),
        highPriority: g.alerts.some((a) => a.highPriority),
        escalationCount: Math.max(...g.alerts.map((a) => Number(a.escalationCount) || 0)),
      }))
      // Loudest first: the table most worth walking to leads the list.
      .sort((a, b) => b.peakDba - a.peakDba);
  }, [activeAlerts]);
  // Counted as tables, not alerts. An "offender" is a table that keeps being
  // noisy; five escalated alerts from the same table is one offender, and
  // calling it five overstates the problem in the one line staff read first.
  const repeatOffenders = [...new Set(
    activeAlerts.filter((v) => v.highPriority).map((v) => v.node || v.table)
  )];

  // Chime only for alerts that appear after the first load — otherwise every
  // page refresh would sound the alarm for alerts already being handled.
  const seenAlertsRef = useRef(null);
  useEffect(() => {
    const ids = new Set(activeAlerts.map((v) => v.id));
    if (seenAlertsRef.current === null) {
      seenAlertsRef.current = ids;
      return;
    }
    const isNew = [...ids].some((id) => !seenAlertsRef.current.has(id));
    seenAlertsRef.current = ids;
    if (isNew) chime.play();
  }, [activeAlerts, chime]);

  const counts = useMemo(() => {
    const c = { quiet: 0, elevated: 0, violation: 0, pending: 0, snoozed: 0, offline: 0 };
    nodes.forEach((n) => { c[statusOf(n, threshold).key] += 1; });
    return c;
  }, [nodes, threshold]);

  const snoozedNodes = useMemo(() => nodes.filter((n) => n.snoozed), [nodes]);

  // Staff only need to hear about coordinators when one has failed — otherwise
  // it is plumbing they should never have to think about. But when it does
  // fail, several tables go dark at once and the cause is not obvious from the
  // table cards alone.
  const [downCoordinators, setDownCoordinators] = useState([]);
  useEffect(() => {
    if (!building?.id) return undefined;
    let alive = true;
    const load = async () => {
      try {
        const { coordinators } = await api.listCoordinators(building.id);
        if (alive) setDownCoordinators(coordinators.filter((c) => !c.online));
      } catch {
        // Never let this break the console.
      }
    };
    load();
    const timer = window.setInterval(load, 15000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [building?.id]);
  // A silent coordinator only matters if its tables have actually gone dark.
  // Tables can also report straight to the server, and warning that a zone is
  // unmonitored while its tables are online sends staff to fix nothing.
  const coordinatorAlerts = useMemo(
    () => downCoordinators.filter((c) => {
      const zoneNodes = nodes.filter((n) => n.zone === c.zone);
      return zoneNodes.length === 0 || zoneNodes.some((n) => !n.online);
    }),
    [downCoordinators, nodes]
  );
  const snoozeNode = useMemo(
    () => nodes.find((n) => n.id === snoozeTarget && !n.snoozed) || null,
    [nodes, snoozeTarget]
  );

  const loudest = useMemo(
    () => reportingNodes(nodes).reduce((best, n) => (!best || n.dba > best.dba ? n : best), null),
    [nodes]
  );

  if (loading || !building || !dataWithAck) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading live monitor…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  // Acknowledges every outstanding alert for one table, not just one of them.
  //
  // A single conversation raises an alert every couple of minutes it continues,
  // so one table can hold four or five. Someone who walks over and quiets that
  // table has handled all of them; making them click "Mark handled" five times,
  // choosing the same outcome each time, is the kind of busywork that teaches
  // staff to stop using the system.
  const confirmAcknowledge = async (group, outcome, note) => {
    setAcking(true);
    setAckError("");
    const alerts = group.alerts;
    try {
      // Sequentially, so a mid-way failure leaves the rest outstanding and
      // visible rather than half-applied with no way to tell which.
      for (const v of alerts) {
        await api.acknowledgeViolation(v.id, outcome, note);
        ackViolation(v.id);
      }
      window.dispatchEvent(new CustomEvent("silencio:dashboard-refresh"));
      window.dispatchEvent(new CustomEvent("silencio:notify", {
        detail: {
          message: alerts.length === 1
            ? `Alert for ${group.table} marked handled.`
            : `${alerts.length} alerts for ${group.table} marked handled.`,
          type: "success",
        },
      }));
      setAckTarget(null);
    } catch (e) {
      setAckError(e.message);
    } finally {
      setAcking(false);
    }
  };

  const refresh = () => window.dispatchEvent(new CustomEvent("silencio:dashboard-refresh"));
  const notify = (message, type = "success") =>
    window.dispatchEvent(new CustomEvent("silencio:notify", { detail: { message, type } }));

  const confirmSnooze = async (node, minutes, reason) => {
    setSnoozing(true);
    setSnoozeError("");
    try {
      await api.snoozeDevice(node.id, minutes, reason);
      setSnoozeTarget(null);
      refresh();
      notify(`${node.table} snoozed for ${minutes} min.`);
    } catch (e) {
      setSnoozeError(e.message);
    } finally {
      setSnoozing(false);
    }
  };

  const resume = async (node) => {
    try {
      await api.resumeDevice(node.id);
      refresh();
      notify(`${node.table} alerts resumed.`);
    } catch (e) {
      notify(e.message, "error");
    }
  };

  const submitIncident = async (payload) => {
    setLoggingIncident(true);
    setIncidentError("");
    try {
      await api.logIncident({ ...payload, building_id: building.id });
      setIncidentOpen(false);
      notify("Incident logged.");
    } catch (e) {
      setIncidentError(e.message);
    } finally {
      setLoggingIncident(false);
    }
  };

  // The whole point of the console: one glance answers "does anything need me?"
  const alarm = activeAlerts.length > 0;
  const watch = !alarm && counts.elevated > 0;
  const banner = alarm
    ? { color: T.red, tint: "rgba(255,77,79,.10)", edge: "rgba(255,77,79,.38)" }
    : watch
      ? { color: T.amber, tint: "rgba(255,176,32,.09)", edge: "rgba(255,176,32,.32)" }
      : { color: T.green, tint: "rgba(61,220,132,.08)", edge: "rgba(61,220,132,.28)" };

  // Count TABLES, not alerts. One noisy table can rack up dozens of alerts over
  // an afternoon, and "33 tables need you" when a single table is loud is both
  // wrong and alarming.
  const tablesNeedingAttention = new Set(activeAlerts.map((v) => v.table)).size;
  const headline = alarm
    ? `${tablesNeedingAttention} table${tablesNeedingAttention === 1 ? "" : "s"} need${tablesNeedingAttention === 1 ? "s" : ""} you`
    : watch
      ? "Getting loud"
      : "All clear";

  // Counts tables as well as alerts. "5 unresolved alerts" over one table reads
  // as five problems; it is one table that has been talking for ten minutes,
  // and the heading above already says "1 table needs you".
  const subline = alarm
    ? (alertGroups.length < activeAlerts.length
        ? `${activeAlerts.length} alerts across ${alertGroups.length} table${alertGroups.length === 1 ? "" : "s"}`
        : `${activeAlerts.length} unresolved alert${activeAlerts.length === 1 ? "" : "s"}`) +
      (repeatOffenders.length > 0
        ? ` · ${repeatOffenders.length} repeat offender${repeatOffenders.length === 1 ? "" : "s"}`
        : "")
    : watch
      ? `${counts.elevated} table${counts.elevated === 1 ? "" : "s"} approaching the limit`
      : "Nothing needs your attention right now";

  return (
    <DashboardLayout activeAlerts={activeAlerts.length} repeatOffenders={repeatOffenders.length}>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes slideUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        @keyframes bannerPulse {
          0%, 100% { box-shadow: 0 0 0 rgba(255, 77, 79, 0); }
          50%      { box-shadow: 0 0 34px rgba(255, 77, 79, 0.20); }
        }
        @keyframes alarmGlow {
          0%, 100% { box-shadow: 0 0 14px rgba(255, 77, 79, 0.22); border-color: rgba(255,77,79,.45); }
          50%      { box-shadow: 0 0 26px rgba(255, 77, 79, 0.45); border-color: rgba(255,77,79,.8); }
        }

        .sm-page { animation: fadeOnly .5s ease both; position: relative; }
        .sm-grid > * { animation: slideUp .4s ease both; }
        .sm-card { transition: transform .18s ease, border-color .2s ease; }
        .sm-card:hover { transform: translateY(-2px); }
        .sm-alarm { animation: alarmGlow 1.6s ease-in-out infinite; }
        .sm-dot { animation: dotPulse 1.8s ease-in-out infinite; }
        .sm-banner-alarm { animation: bannerPulse 2.4s ease-in-out infinite; }
        .sm-ack-btn { transition: transform .15s ease, box-shadow .2s ease; }
        .sm-ack-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 22px rgba(255, 212, 0, .28); }
        .sm-alert-row { animation: slideUp .35s ease both; transition: border-color .2s ease; }
        .sm-chip { transition: border-color .18s ease, color .18s ease; }
        .sm-sound { transition: border-color .18s ease, color .18s ease, background .18s ease; }
        .sm-sound:hover { border-color: ${T.line2}; }

        .sm-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .sm-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .sm-content { position: relative; z-index: 1; }
      `}</style>

      <div className="sm-wave-wrap">
        <svg className="sm-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="sm-page sm-content">
        {/* Header — identity and controls only; the state lives in the banner. */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 14, marginBottom: 18 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "1.5px", color: T.yellow, marginBottom: 5 }}>
              STAFF CONSOLE
            </div>
            <h1 style={{ fontSize: 25, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>
              {building.name}
            </h1>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              className="sm-ack-btn"
              onClick={() => { setIncidentOpen((o) => !o); setIncidentError(""); }}
              style={{
                display: "inline-flex", alignItems: "center", gap: 8,
                padding: "10px 16px", borderRadius: 13, fontSize: 13, fontWeight: 700,
                background: incidentOpen ? T.card : T.yellow,
                color: incidentOpen ? T.inkSoft : T.bg,
                border: `1px solid ${incidentOpen ? T.line2 : T.yellow}`,
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
                stroke={incidentOpen ? T.inkSoft : T.bg} strokeWidth="2.2" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Log incident
            </button>
            <button
              className="sm-sound"
              onClick={chime.arm}
              title={chime.armed ? "Alert sound is on" : "Browsers block sound until you allow it — click to enable"}
              style={{
                display: "inline-flex", alignItems: "center", gap: 8,
                padding: "10px 14px", borderRadius: 13, fontSize: 12, fontWeight: 600,
                background: T.card, color: chime.armed ? T.ink : T.inkSoft,
                border: `1px solid ${chime.armed ? T.line2 : T.line}`,
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
                stroke={chime.armed ? T.green : T.inkFaint} strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                {chime.armed
                  ? <><path d="M15.5 8.5a5 5 0 010 7" /><path d="M18.5 5.5a9 9 0 010 13" /></>
                  : <path d="M22 9l-6 6M16 9l6 6" />}
              </svg>
              {chime.armed ? "Sound on" : "Enable sound"}
            </button>
            <BuildingSelector />
            <LiveStatus />
          </div>
        </div>

        {/* THE GLANCE — readable from across the desk. */}
        <div
          className={alarm ? "sm-banner-alarm" : ""}
          style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            flexWrap: "wrap", gap: 20,
            background: banner.tint, border: `1px solid ${banner.edge}`,
            borderRadius: 24, padding: "26px 30px", marginBottom: 22,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 20, minWidth: 0 }}>
            <span
              className="sm-dot"
              style={{ width: 16, height: 16, borderRadius: "50%", background: banner.color, flexShrink: 0 }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{
                fontSize: 42, fontWeight: 700, lineHeight: 1.05, color: banner.color,
                fontFamily: "Space Grotesk, sans-serif", letterSpacing: "-1px",
              }}>
                {headline}
              </div>
              <div style={{ fontSize: 14, color: T.inkSoft, marginTop: 7 }}>{subline}</div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 26, flexShrink: 0 }}>
            <Metric label="Loudest now" value={loudest ? formatDba(loudest.dba) : "—"} unit="dBA"
              sub={loudest ? loudest.table : "no readings"} color={loudest ? statusOf(loudest, threshold).color : T.inkFaint} />
            <Metric label="Quiet limit" value={threshold} unit="dBA" sub="building default" color={T.yellow} />
            <Metric label="Tables" value={nodes.length} sub={`${counts.offline} offline`} color={T.ink} />
          </div>
        </div>

        {coordinatorAlerts.length > 0 && (
          <div style={{
            background: "rgba(255,77,79,.10)", border: "1px solid rgba(255,77,79,.38)",
            borderRadius: 18, padding: "16px 20px", marginBottom: 22,
          }}>
            {coordinatorAlerts.map((c) => (
              <div key={c.coordinatorId} style={{ display: "flex", alignItems: "center", gap: 13, flexWrap: "wrap" }}>
                <span className="sm-dot" style={{ width: 11, height: 11, borderRadius: "50%", background: T.red, flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: T.red, fontFamily: "Space Grotesk" }}>
                    {c.zone || c.coordinatorId} is not reporting
                  </div>
                  <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 4 }}>
                    {c.tables === 0
                      ? "The zone unit has stopped. No tables are assigned to it yet — check its power."
                      : `${c.impact} — the zone unit has stopped, so those tables are not being monitored. Check its power. Report it if it does not come back.`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {incidentOpen && (
          <LogIncidentForm
            nodes={nodes}
            busy={loggingIncident}
            error={incidentError}
            onCancel={() => { setIncidentOpen(false); setIncidentError(""); }}
            onConfirm={submitIncident}
          />
        )}

        {/* Snoozed tables are surfaced deliberately — a silenced table that
            nobody remembers silencing is worse than a noisy one. */}
        {snoozedNodes.length > 0 && (
          <div style={{
            background: T.card, border: `1px solid ${T.line}`, borderRadius: 18,
            padding: "14px 18px", marginBottom: 22,
          }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em", marginBottom: 10 }}>
              SNOOZED — ALERTS PAUSED
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {snoozedNodes.map((n) => (
                <div key={n.id} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, fontSize: 14, fontFamily: "Space Grotesk", color: T.ink, minWidth: 52 }}>
                    {n.table}
                  </span>
                  <span style={{ fontSize: 13, color: T.inkSoft, flex: 1, minWidth: 180 }}>
                    {n.snoozeReason}
                    <span style={{ color: T.inkFaint }}> · {minutesLeft(n.snoozedUntil)} min left</span>
                    {n.snoozedBy && <span style={{ color: T.inkFaint }}> · by {n.snoozedBy}</span>}
                  </span>
                  <button onClick={() => resume(n)} style={{
                    padding: "7px 14px", borderRadius: 10, fontSize: 12, fontWeight: 700,
                    background: "transparent", color: T.yellow,
                    border: `1px solid ${T.line2}`, cursor: "pointer",
                  }}>Resume alerts</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Alerts come before tables — this console is for responding, not browsing. */}
        {activeAlerts.length > 0 && (
          <div style={{ marginBottom: 26 }}>
            <SectionHeading>Needs attention</SectionHeading>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {alertGroups.map((g) => (
                <div key={g.key} className="sm-alert-row" style={{
                  background: T.card, borderRadius: 18, padding: "18px 20px",
                  border: `1px solid ${g.highPriority ? "rgba(255,77,79,.45)" : T.line}`,
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                    <span className="sm-dot" style={{ width: 11, height: 11, borderRadius: "50%", background: T.red, flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 11, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 700, fontSize: 20, fontFamily: "Space Grotesk", color: T.ink }}>{g.table}</span>
                        <span style={{ fontSize: 13, color: T.inkSoft }}>{g.zone}</span>
                        <span style={{ background: T.redDim, color: T.red, fontSize: 13, fontWeight: 700, padding: "3px 11px", borderRadius: 9 }}>
                          {g.peakDba} dBA
                          {g.alerts.length > 1 && <span style={{ fontWeight: 500, opacity: .8 }}> peak</span>}
                        </span>
                        {g.alerts.length > 1 && (
                          <span style={{ background: T.card2, color: T.inkSoft, fontSize: 12, fontWeight: 600, padding: "3px 10px", borderRadius: 999 }}>
                            {g.alerts.length} alerts
                          </span>
                        )}
                        {g.highPriority && (
                          <span style={{ background: "rgba(255,77,79,.12)", color: T.red, fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 999 }}>
                            Repeat · {g.escalationCount}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 5 }}>
                        {/* fmtTime already ends in "ago" - do not add another. */}
                        {g.alerts.length > 1
                          ? `latest ${fmtTime(g.newest)} · first ${fmtTime(g.oldest)}`
                          : `${fmtTime(g.newest)} · sustained ${fmtDur(g.alerts[0].dur)}`}
                      </div>
                    </div>
                    <button className="sm-ack-btn" onClick={() => { setAckTarget(g.key); setAckError(""); }} style={{
                      padding: "12px 22px", borderRadius: 13, background: T.yellow,
                      color: T.bg, fontWeight: 700, fontSize: 14, border: "none", flexShrink: 0,
                    }}>
                      {g.alerts.length > 1 ? `Mark all ${g.alerts.length} handled` : "Mark handled"}
                    </button>
                  </div>
                  {ackTarget === g.key && (
                    <ResolveAlertForm
                      busy={acking}
                      error={ackError}
                      onCancel={() => { setAckTarget(null); setAckError(""); }}
                      onConfirm={(outcome, note) => confirmAcknowledge(g, outcome, note)}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tables */}
        <SectionHeading right={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[["Quiet", counts.quiet, T.green], ["Elevated", counts.elevated, T.amber],
              ["Too loud", counts.violation, T.red], ["Snoozed", counts.snoozed, T.inkSoft],
              ["No reading", counts.pending, T.inkFaint],
              ["Offline", counts.offline, T.off]].map(([label, count, color]) => (
              <span key={label} className="sm-chip" style={{
                display: "inline-flex", alignItems: "center", gap: 7,
                padding: "6px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600,
                background: T.card, border: `1px solid ${T.line}`, color: T.inkSoft,
              }}>
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: color }} />
                <span style={{ color: T.ink, fontWeight: 700 }}>{count}</span> {label}
              </span>
            ))}
          </div>
        }>Tables</SectionHeading>

        {/* Rendered full width rather than inside the card — the duration and
            reason chips need room to sit on one line. */}
        {snoozeNode && (
          <div style={{ marginBottom: 14 }}>
            <SnoozeForm
              table={snoozeNode.table}
              busy={snoozing}
              error={snoozeError}
              onCancel={() => { setSnoozeTarget(null); setSnoozeError(""); }}
              onConfirm={(minutes, reason) => confirmSnooze(snoozeNode, minutes, reason)}
            />
          </div>
        )}

        {nodes.length === 0 ? (
          <div style={{ background: T.card, borderRadius: 20, padding: 40, border: `1px solid ${T.line}`, textAlign: "center", color: T.inkFaint }}>
            No monitoring units deployed in {building.name} yet.
          </div>
        ) : (
          <div className="sm-grid" key={building.id} style={{
            display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(268px, 1fr))", gap: 14,
          }}>
            {nodes.map((n, i) => {
              const s = statusOf(n, threshold);
              const alarming = s.key === "violation";
              const limit = thresholdFor(n, threshold);
              return (
                <div key={n.id} className={`sm-card ${alarming ? "sm-alarm" : ""}`} style={{
                  background: T.card, borderRadius: 20, padding: "20px 20px 17px",
                  border: `1px solid ${alarming ? "rgba(255,77,79,.45)" : T.line}`,
                  animationDelay: `${i * 0.05}s`,
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 700, fontSize: 19, fontFamily: "Space Grotesk", color: T.ink }}>{n.table}</span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 700, color: s.color }}>
                      <span className={alarming ? "sm-dot" : ""} style={{ width: 8, height: 8, borderRadius: "50%", background: s.color }} />
                      {s.label}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 3 }}>
                    {n.zone} · {n.id}
                  </div>
                  {n.snoozed && n.snoozeReason && (
                    <div style={{ fontSize: 11, color: T.inkSoft, marginTop: 6 }}>
                      Snoozed: {n.snoozeReason} · {minutesLeft(n.snoozedUntil)} min left
                    </div>
                  )}

                  <div style={{ margin: "16px 0 11px", display: "flex", alignItems: "baseline", gap: 7 }}>
                    <span style={{
                      fontSize: 46, fontWeight: 800, lineHeight: 1, fontFamily: "Space Grotesk",
                      letterSpacing: "-1.5px", color: n.online ? s.color : T.inkFaint,
                    }}>{n.online ? formatDba(n.dba) : "—"}</span>
                    <span style={{ fontSize: 13, color: T.inkFaint }}>dBA</span>
                  </div>

                  {/* Level relative to this table's own limit, not a fixed span. */}
                  <div style={{ height: 7, borderRadius: 7, background: "#232328", overflow: "hidden", position: "relative" }}>
                    <div style={{
                      width: `${Math.min(100, Math.max(0, ((n.online && Number.isFinite(n.dba) ? n.dba : 0) / Math.max(limit * 1.35, 1)) * 100))}%`,
                      height: "100%", borderRadius: 7,
                      background: s.key === "offline" ? "#33333a" : s.color,
                      transition: "width .6s ease, background .6s ease",
                    }} />
                    <div style={{
                      position: "absolute", top: -2, bottom: -2, left: `${(1 / 1.35) * 100}%`,
                      width: 2, background: T.line2, borderRadius: 2,
                    }} title={`limit ${limit} dBA`} />
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 11, fontSize: 11, color: T.inkFaint }}>
                    <span>
                      {Number.isFinite(n.baselineDba) ? <>usual {n.baselineDba} dBA</> : "learning usual level"}
                    </span>
                    <span style={{ color: n.thresholdSource === "adaptive" ? T.yellow : T.inkFaint }}>
                      limit {limit}{n.thresholdSource === "adaptive" && " · learned"}
                    </span>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 9, fontSize: 11, color: T.inkFaint }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ width: 5, height: 5, borderRadius: "50%", background: n.online ? T.green : "#33333a" }} />
                      {n.online ? "reporting" : `last seen ${fmtLastSeen(n.lastSeen)}`}
                    </span>
                    {n.snoozed ? (
                      <button onClick={() => resume(n)} style={{
                        padding: "5px 11px", borderRadius: 9, fontSize: 11, fontWeight: 700,
                        background: "transparent", color: T.yellow,
                        border: `1px solid ${T.line2}`, cursor: "pointer",
                      }}>Resume</button>
                    ) : (
                      <button
                        onClick={() => { setSnoozeTarget(snoozeTarget === n.id ? null : n.id); setSnoozeError(""); }}
                        style={{
                          padding: "5px 11px", borderRadius: 9, fontSize: 11, fontWeight: 700,
                          background: "transparent", color: T.inkSoft,
                          border: `1px solid ${T.line2}`, cursor: "pointer",
                        }}
                      >Snooze</button>
                    )}
                  </div>

                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function Metric({ label, value, unit, sub, color }) {
  return (
    <div style={{ minWidth: 92 }}>
      <div style={{ fontSize: 11, color: T.inkSoft, letterSpacing: ".04em", marginBottom: 6 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 5 }}>
        <span style={{ fontSize: 26, fontWeight: 800, color, fontFamily: "Space Grotesk", letterSpacing: "-.5px" }}>{value}</span>
        {unit && <span style={{ fontSize: 12, color: T.inkFaint }}>{unit}</span>}
      </div>
      {sub && <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}

function SectionHeading({ children, right }) {
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      flexWrap: "wrap", gap: 12, marginBottom: 13,
    }}>
      <h2 style={{ fontSize: 17, fontWeight: 700, fontFamily: "Space Grotesk", color: T.ink }}>{children}</h2>
      {right}
    </div>
  );
}
