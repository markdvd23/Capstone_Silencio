import { useEffect, useMemo, useState } from "react";
import DashboardLayout, { LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import ResolveAlertForm from "../components/ResolveAlertForm";
import { useBuilding } from "../context/BuildingContext";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { T } from "../theme/tokens";
import { fmtTime, fmtDur } from "../lib/format";
import { api } from "../lib/api";

export default function Alerts() {
  const { building } = useBuilding();
  const { dataWithAck, loading, error, ackViolation } = useDashboardData();
  const [tab, setTab] = useState("active");
  const [ackTarget, setAckTarget] = useState(null);
  const [acking, setAcking] = useState(false);
  const [ackError, setAckError] = useState("");
  const [incidents, setIncidents] = useState([]);

  // Manual incidents live outside the sensor pipeline, so they are fetched
  // separately rather than riding along in the dashboard payload.
  useEffect(() => {
    if (!building?.id) return undefined;
    let alive = true;
    (async () => {
      try {
        const { incidents: rows } = await api.listIncidents(building.id);
        if (alive) setIncidents(rows);
      } catch {
        // The alert tabs stay usable even if this fails.
      }
    })();
    return () => { alive = false; };
  }, [building?.id, tab]);

  const buildingViolations = useMemo(
    () => (dataWithAck?.violations || []).filter((v) => v.building === building?.id),
    [dataWithAck?.violations, building?.id]
  );

  const openNoteForm = (v) => {
    setAckTarget(v.id);
    setAckError("");
  };

  const confirmAcknowledge = async (v, outcome, note) => {
    setAcking(true);
    setAckError("");
    try {
      await api.acknowledgeViolation(v.id, outcome, note);
      ackViolation(v.id);
      window.dispatchEvent(new CustomEvent("silencio:dashboard-refresh"));
      window.dispatchEvent(new CustomEvent("silencio:notify", { detail: { message: `Alert for ${v.table} marked handled.`, type: "success" } }));
      setAckTarget(null);
    } catch (e) {
      setAckError(e.message);
    } finally {
      setAcking(false);
    }
  };

  const active = buildingViolations.filter((v) => !v.ack);
  const resolved = buildingViolations.filter((v) => v.ack);
  const repeatOffenders = active.filter((v) => v.highPriority).length;
  const list = tab === "active" ? active : tab === "resolved" ? resolved : [];

  if (loading || !building || !dataWithAck) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading alerts…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout activeAlerts={active.length} repeatOffenders={repeatOffenders}>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes alertPulse {
          0%, 100% { box-shadow: 0 0 18px rgba(255, 77, 79, 0.25); }
          50%      { box-shadow: 0 0 28px rgba(255, 77, 79, 0.55); }
        }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes slideUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }

        .al-page { animation: fadeOnly .5s ease both; position: relative; }

        .al-list > * { animation: slideUp .35s ease both; }
        .al-list > *:nth-child(1) { animation-delay: .04s; }
        .al-list > *:nth-child(2) { animation-delay: .10s; }
        .al-list > *:nth-child(3) { animation-delay: .16s; }
        .al-list > *:nth-child(4) { animation-delay: .22s; }
        .al-list > *:nth-child(5) { animation-delay: .28s; }
        .al-list > *:nth-child(6) { animation-delay: .34s; }

        .al-tab {
          transition: background .18s ease, color .18s ease, border-color .18s ease;
        }
        .al-card {
          transition: transform .18s ease, border-color .18s ease, box-shadow .2s ease;
        }
        .al-card:hover {
          transform: translateY(-1px);
          border-color: rgba(255, 212, 0, 0.18);
        }
        .al-icon-active { animation: alertPulse 2.4s ease-in-out infinite; }
        .al-icon-circle {
          transition: background .35s ease, box-shadow .35s ease;
        }
        .al-ack-btn {
          transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease;
        }
        .al-ack-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }
        .al-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .al-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .al-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .al-content { position: relative; z-index: 1; }
      `}</style>

      <div className="al-wave-wrap">
        <svg className="al-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="al-page al-content">
        <CustomTopBar buildingName={building.name} />

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 16 }}>
          <div style={{ fontSize: 13, color: T.inkSoft }}>Repeat offender alerts</div>
          <div style={{
            minWidth: 28, height: 28, borderRadius: 999, display: "inline-flex",
            alignItems: "center", justifyContent: "center", padding: "0 10px",
            background: repeatOffenders > 0 ? T.red : T.bg2,
            color: repeatOffenders > 0 ? T.bg : T.inkSoft,
            fontWeight: 700,
            fontSize: 12,
            border: `1px solid ${repeatOffenders > 0 ? T.red : T.line}`,
          }}>
            {repeatOffenders}
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
          {[["active", "Active", active.length], ["resolved", "Resolved", resolved.length],
            ["incidents", "Logged by staff", incidents.length]].map(([id, lbl, c]) => (
            <button key={id} onClick={() => setTab(id)} className="al-tab" style={{
              padding: "10px 18px", borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: "pointer",
              background: tab === id ? T.yellow : T.card, color: tab === id ? T.bg : T.inkSoft,
              border: `1px solid ${tab === id ? T.yellow : T.line}`,
            }}>{lbl} · {c}</button>
          ))}
        </div>

        <div className="al-list" key={`${tab}-${building.id}`} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Incidents staff typed in themselves — noise the sensors never saw. */}
          {tab === "incidents" && (
            incidents.length === 0 ? (
              <div className="al-card" style={{
                background: T.card, borderRadius: 20, padding: 40,
                border: `1px solid ${T.line}`, textAlign: "center", color: T.inkFaint,
              }}>
                No incidents logged in {building.name} yet.
                <div style={{ fontSize: 12, marginTop: 8 }}>
                  Use “Log incident” on the Live Monitor to record noise the sensors didn’t catch.
                </div>
              </div>
            ) : incidents.map((inc) => {
              const sev = inc.severity === "high" ? T.red : inc.severity === "low" ? T.green : T.amber;
              return (
                <div key={inc.id} className="al-card" style={{
                  background: T.card, borderRadius: 20, padding: 18,
                  border: `1px solid ${T.line}`, borderLeft: `3px solid ${sev}`,
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 11, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 700, fontSize: 16, fontFamily: "Space Grotesk", color: T.ink }}>
                      {inc.location}
                    </span>
                    <span style={{
                      background: "rgba(255,255,255,.05)", color: sev, fontSize: 11, fontWeight: 700,
                      padding: "3px 10px", borderRadius: 999, textTransform: "capitalize",
                    }}>{inc.severity}</span>
                    <span style={{ fontSize: 12, color: T.inkSoft }}>
                      {inc.source === "student_complaint" ? "Student complaint"
                        : inc.source === "staff_observation" ? "Staff observation" : "Other"}
                    </span>
                    {!inc.nodeId && (
                      <span style={{ fontSize: 11, color: T.inkFaint }}>· no sensor here</span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 9, lineHeight: 1.5 }}>
                    {inc.description}
                  </div>
                  {inc.outcomeLabel && (
                    <div style={{
                      display: "inline-block", marginTop: 10, fontSize: 12, fontWeight: 600,
                      color: T.green, background: "rgba(61, 220, 132, 0.10)",
                      border: "1px solid rgba(61, 220, 132, 0.28)", borderRadius: 999, padding: "4px 11px",
                    }}>{inc.outcomeLabel}</div>
                  )}
                  <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 10 }}>
                    {new Date(inc.at).toLocaleString()}{inc.reportedBy && ` · logged by ${inc.reportedBy}`}
                  </div>
                </div>
              );
            })
          )}

          {tab !== "incidents" && list.length === 0 && (
            <div className="al-card" style={{
              background: T.card, borderRadius: 20, padding: 40,
              border: `1px solid ${T.line}`, textAlign: "center", color: T.inkFaint
            }}>No {tab} alerts in {building.name} 🎉</div>
          )}
          {list.map((v) => (
            <div key={v.key} className="al-card" style={{
              background: T.card, borderRadius: 20, padding: 18,
              border: `1px solid ${v.highPriority ? T.red : T.line}`,
              boxShadow: v.highPriority ? "0 0 0 1px rgba(255,77,79,0.08)" : undefined,
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                <div className={`al-icon-circle ${v.ack ? "" : "al-icon-active"}`} style={{
                  width: 46, height: 46, borderRadius: 13, flexShrink: 0,
                  background: v.ack ? T.greenDim : T.redDim,
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                    stroke={v.ack ? T.green : T.red} strokeWidth="2" strokeLinecap="round">
                    {v.ack ? <path d="M5 13l4 4L19 7" /> : <path d="M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />}
                  </svg>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 700, fontSize: 16, fontFamily: "Space Grotesk" }}>{v.table}</span>
                    <span style={{ fontSize: 13, color: T.inkSoft }}>{v.zone}</span>
                    {v.highPriority && (
                      <span style={{ background: "rgba(255,77,79,.12)", color: T.red, fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 999 }}>
                        Repeat offender · {v.escalationCount}
                      </span>
                    )}
                    <span style={{ background: T.redDim, color: T.red, fontSize: 12, fontWeight: 700, padding: "2px 9px", borderRadius: 8 }}>{v.dba} dBA</span>
                  </div>
                  <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 4 }}>
                    {fmtTime(v.ago)} · sustained {fmtDur(v.dur)} · {v.node}
                    {v.ack && v.handledBy && (
                      <span style={{ color: T.green }}> · handled by {v.handledBy}</span>
                    )}
                  </div>
                  {v.ack && v.outcomeLabel && (
                    <div style={{
                      display: "inline-block", marginTop: 8, fontSize: 12, fontWeight: 600,
                      color: T.green, background: "rgba(61, 220, 132, 0.10)",
                      border: "1px solid rgba(61, 220, 132, 0.28)",
                      borderRadius: 999, padding: "4px 11px",
                    }}>
                      {v.outcomeLabel}
                    </div>
                  )}
                  {v.ack && v.note && (
                    <div style={{
                      marginTop: 8, fontSize: 12, color: T.inkSoft,
                      background: "rgba(61, 220, 132, 0.07)", border: "1px solid rgba(61, 220, 132, 0.25)",
                      borderRadius: 10, padding: "7px 11px",
                    }}>
                      “{v.note}”
                    </div>
                  )}
                </div>
                {!v.ack ? (
                  <button className="al-ack-btn" onClick={() => openNoteForm(v)} style={{
                    padding: "10px 18px", borderRadius: 12, background: T.yellow,
                    color: T.bg, fontWeight: 700, fontSize: 13, border: "none", cursor: "pointer", flexShrink: 0,
                  }}>Acknowledge</button>
                ) : (
                  <span style={{ fontSize: 12, color: T.green, fontWeight: 600, flexShrink: 0,
                    display: "flex", alignItems: "center", gap: 6 }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={T.green} strokeWidth="2.4" strokeLinecap="round">
                      <path d="M5 13l4 4L19 7" />
                    </svg>
                    Resolved
                  </span>
                )}
              </div>
              {ackTarget === v.id && !v.ack && (
                <ResolveAlertForm
                  busy={acking}
                  error={ackError}
                  onCancel={() => { setAckTarget(null); setAckError(""); }}
                  onConfirm={(outcome, note) => confirmAcknowledge(v, outcome, note)}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar({ buildingName }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Alerts</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Respond to noise alerts · {buildingName}</p>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <BuildingSelector />
        <LiveStatus />
      </div>
    </div>
  );
}