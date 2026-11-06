import { useState, useEffect } from "react";
import DashboardLayout, { SectionTitle, TopBar } from "../components/DashboardLayout";
import EmailStatus from "../components/EmailStatus";
import { T } from "../theme/tokens";
import { api } from "../lib/api";

function thresholdZone(t) {
  if (t <= 42) return { label: "Strict", color: T.green, desc: "Best for silent study zones (matches WHO guidelines)" };
  if (t <= 50) return { label: "Balanced", color: T.amber, desc: "Tolerates ambient sound while flagging conversations" };
  return { label: "Lax", color: T.red, desc: "Only flags loud disruptions — not recommended for study areas" };
}

export default function Settings() {
  const [threshold, setThreshold] = useState(43);
  const [sensitivity, setSensitivity] = useState(600);
  const [msg, setMsg] = useState("");
  const [refreshNotice, setRefreshNotice] = useState("");
  const [alerts, setAlerts] = useState([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState("");
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState("");
  const [roles, setRoles] = useState([]);
  const [audit, setAudit] = useState([]);

  useEffect(() => {
    let cancelled = false;
    const loadSettings = async () => {
      setSettingsLoading(true);
      setSettingsError("");
      try {
        const result = await api.getSettings();
        if (cancelled) return;
        setThreshold(result.settings.threshold ?? 43);
        setSensitivity(result.settings.sensitivity ?? 600);
        setRoles(result.settings.roles || []);
        setAudit(result.settings.audit || []);
      } catch (e) {
        if (!cancelled) setSettingsError(e.message);
      } finally {
        if (!cancelled) setSettingsLoading(false);
      }
    };

    const refreshListener = async () => {
      try {
        const result = await api.getSettings();
        setAudit(result.settings.audit || []);
        setRefreshNotice("Activity log refreshed from admin changes.");
        setTimeout(() => setRefreshNotice(""), 3500);
      } catch (e) {
        console.warn("Failed to refresh settings audit", e);
      }
    };

    const loadAlerts = async () => {
      setAlertsLoading(true);
      setAlertsError("");
      try {
        const result = await api.listSecurityAlerts();
        if (!cancelled) setAlerts(result.alerts || []);
      } catch (e) {
        if (!cancelled) setAlertsError(e.message);
      } finally {
        if (!cancelled) setAlertsLoading(false);
      }
    };

    loadSettings();
    loadAlerts();
    window.addEventListener("silencio:admin-refresh", refreshListener);
    return () => {
      cancelled = true;
      window.removeEventListener("silencio:admin-refresh", refreshListener);
    };
  }, []);

  if (settingsLoading) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading settings…</div>
        {settingsError && <div style={{ padding: 24, color: T.red }}>{settingsError}</div>}
      </DashboardLayout>
    );
  }

  const zone = thresholdZone(threshold);

  const handleSave = async () => {
    try {
      const result = await api.saveSettings({ threshold, sensitivity });
      setThreshold(result.settings.threshold ?? threshold);
      setSensitivity(result.settings.sensitivity ?? sensitivity);
      setAudit(result.settings.audit || []);
      setMsg("Settings saved securely to the backend.");
    } catch (e) {
      setMsg(e.message);
    }
    setTimeout(() => setMsg(""), 4000);
  };

  const handleResolveAlert = async (id) => {
    try {
      await api.resolveSecurityAlert(id);
      setAlerts((current) => current.map((alert) => (alert.id === id ? { ...alert, resolved_at: new Date().toISOString() } : alert)));
    } catch (e) {
      setAlertsError(e.message);
    }
  };

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes auditBreath {
          0%, 100% { border-color: rgba(255, 212, 0, 0.15); }
          50%      { border-color: rgba(255, 212, 0, 0.35); }
        }

        .st-page { animation: fadeOnly .5s ease both; position: relative; }
        .st-stagger > * { animation: fadeOnly .5s ease both; }
        .st-stagger > *:nth-child(1) { animation-delay: .04s; }
        .st-stagger > *:nth-child(2) { animation-delay: .14s; }
        .st-stagger > *:nth-child(3) { animation-delay: .24s; }

        .st-card {
          transition: transform .18s ease, border-color .18s ease, box-shadow .2s ease;
        }
        .st-card:hover {
          transform: translateY(-1px);
          border-color: rgba(255, 212, 0, 0.18);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
        }

        .st-slider {
          -webkit-appearance: none; appearance: none;
          width: 100%; height: 6px; border-radius: 6px;
          background: linear-gradient(to right, ${T.green} 0%, ${T.amber} 50%, ${T.red} 100%);
          outline: none;
        }
        .st-slider::-webkit-slider-thumb {
          -webkit-appearance: none; appearance: none;
          width: 22px; height: 22px; border-radius: 50%;
          background: ${T.yellow};
          border: 3px solid ${T.bg};
          box-shadow: 0 0 0 1px ${T.yellow}, 0 0 12px rgba(255, 212, 0, 0.5);
          cursor: pointer;
          transition: transform .12s ease;
        }
        .st-slider::-webkit-slider-thumb:hover { transform: scale(1.1); }
        .st-slider::-moz-range-thumb {
          width: 22px; height: 22px; border-radius: 50%;
          background: ${T.yellow};
          border: 3px solid ${T.bg};
          box-shadow: 0 0 0 1px ${T.yellow}, 0 0 12px rgba(255, 212, 0, 0.5);
          cursor: pointer;
        }

        .st-sens-btn {
          transition: background .2s ease, color .2s ease, border-color .2s ease, transform .12s ease;
        }
        .st-sens-btn:not(.active):hover { transform: translateY(-1px); border-color: ${T.line2}; }

        .st-save {
          transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease;
        }
        .st-save:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }

        .st-audit-list > * { animation: slideUp .35s ease both; }
        .st-audit-list > *:nth-child(1) { animation-delay: .35s; }
        .st-audit-list > *:nth-child(2) { animation-delay: .42s; }
        .st-audit-list > *:nth-child(3) { animation-delay: .49s; }
        .st-audit-list > *:nth-child(4) { animation-delay: .56s; }

        .st-audit-icon { animation: auditBreath 3s ease-in-out infinite; }
        .st-dot { animation: dotPulse 1.8s ease-in-out infinite; }
        .st-role-dot { animation: dotPulse 2.4s ease-in-out infinite; }

        .st-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .st-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .st-content { position: relative; z-index: 1; }
      `}</style>

      <div className="st-wave-wrap">
        <svg className="st-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="st-page st-content">
        <TopBar title="Settings" subtitle="Thresholds, access control, and activity log" />

        <div className="st-stagger" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div className="st-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Noise threshold</SectionTitle>

            <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
              <span style={{ fontSize: 48, fontWeight: 700, color: T.yellow, fontFamily: "Space Grotesk", lineHeight: 1, transition: "color .3s ease" }}>
                {threshold}
              </span>
              <span style={{ color: T.inkFaint, fontSize: 15 }}>dBA</span>
              <span style={{ marginLeft: "auto", padding: "5px 12px", borderRadius: 14, fontSize: 11, fontWeight: 700,
                background: `${zone.color}22`, color: zone.color, letterSpacing: "0.4px" }}>
                {zone.label.toUpperCase()}
              </span>
            </div>

            <input type="range" min="35" max="60" value={threshold}
              onChange={(e) => setThreshold(+e.target.value)} className="st-slider"
              style={{ marginTop: 18 }} />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: T.inkFaint, marginTop: 6 }}>
              <span>35</span><span>WHO: 40–45</span><span>60</span>
            </div>
            <p style={{ fontSize: 12, color: T.inkFaint, marginTop: 10, lineHeight: 1.5 }}>{zone.desc}</p>

            <div style={{ fontSize: 13, fontWeight: 600, margin: "22px 0 8px" }}>Alert sensitivity (sustained exceedance)</div>
            <div style={{ display: "flex", gap: 8 }}>
              {[400, 600, 800].map((s) => (
                <button key={s} onClick={() => setSensitivity(s)}
                  className={`st-sens-btn ${sensitivity === s ? "active" : ""}`}
                  style={{
                    flex: 1, padding: 10, borderRadius: 11, fontSize: 13, fontWeight: 600, cursor: "pointer",
                    background: sensitivity === s ? T.yellow : "#202024",
                    color: sensitivity === s ? T.bg : T.inkSoft,
                    border: `1px solid ${sensitivity === s ? T.yellow : T.line}`,
                  }}>{s}ms</button>
              ))}
            </div>

            <button onClick={handleSave} className="st-save" style={{
              width: "100%", marginTop: 22, padding: 12, borderRadius: 12, border: "none",
              background: T.yellow, color: T.bg, fontWeight: 700, fontSize: 13, cursor: "pointer",
            }}>Save changes</button>

            {msg && (
              <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 10, fontSize: 12,
                background: "rgba(61,220,132,.08)", border: `1px solid rgba(61,220,132,.25)`, color: T.green }}>
                {msg}
              </div>
            )}
            {refreshNotice && (
              <div style={{ marginTop: 14, padding: "10px 14px", borderRadius: 10, fontSize: 12,
                background: "rgba(42, 160, 255, 0.1)", border: `1px solid rgba(42, 160, 255, 0.22)`, color: T.ink }}>
                {refreshNotice}
              </div>
            )}
          </div>

          <EmailStatus />

          <div className="st-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Role-based access</SectionTitle>
            {roles.map(([role, who, perm]) => (
              <div key={role} style={{ background: "#1d1d22", borderRadius: 13, padding: "14px 16px", marginBottom: 12, border: `1px solid ${T.line}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="st-role-dot" style={{ width: 7, height: 7, borderRadius: "50%", background: T.yellow, display: "inline-block" }} />
                    {role}
                  </span>
                  <span style={{ fontSize: 12, color: T.inkSoft }}>{who}</span>
                </div>
                <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 6, lineHeight: 1.5 }}>{perm}</div>
              </div>
            ))}
          </div>

          <div className="st-card" style={{
            gridColumn: "1 / -1",
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle right={<span style={{ fontSize: 12, color: T.inkFaint }}>last 4 actions</span>}>Admin activity log</SectionTitle>
            <div className="st-audit-list">
              {audit.map(([who, act, details, when], i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 0", borderBottom: i < audit.length - 1 ? `1px solid ${T.line}` : "none" }}>
                  <div className="st-audit-icon" style={{
                    width: 34, height: 34, borderRadius: 10, background: "#2a2510",
                    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                    border: `1px solid rgba(255, 212, 0, 0.15)`,
                  }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={T.yellow} strokeWidth="2">
                      <circle cx="12" cy="12" r="9" /><path d="M12 8v4l3 2" />
                    </svg>
                  </div>
                  <div style={{ flex: 1, fontSize: 13 }}><b>{who}</b> · {details || act}</div>
                  <span style={{ fontSize: 12, color: T.inkFaint }}>{when ? new Date(when).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : act}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="st-card" style={{
            gridColumn: "1 / -1",
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle right={<span style={{ fontSize: 12, color: T.inkFaint }}>{alertsLoading ? "loading…" : `${alerts.length} alerts`}</span>}>Security alerts</SectionTitle>
            {alertsError && <div style={{ color: T.red, fontSize: 13, marginBottom: 10 }}>{alertsError}</div>}
            {alerts.length === 0 && !alertsLoading ? (
              <div style={{ fontSize: 13, color: T.inkSoft }}>No active security alerts.</div>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {alerts.map((alert) => (
                  <div key={alert.id} style={{
                    display: "flex", justifyContent: "space-between", gap: 12,
                    padding: "12px 14px", borderRadius: 14, background: "#1d1d22",
                    border: `1px solid ${T.line}`,
                    opacity: alert.resolved_at ? 0.6 : 1,
                  }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{alert.title}</div>
                      <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 4 }}>{alert.details}</div>
                      <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 4 }}>
                        {alert.user_email || "Unknown user"} · {alert.ip_address || "unknown IP"}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
                      <span style={{ fontSize: 11, padding: "4px 8px", borderRadius: 999, background: `${severityColor(alert.severity)}22`, color: severityColor(alert.severity), fontWeight: 700 }}>
                        {alert.severity}
                      </span>
                      {!alert.resolved_at && (
                        <button onClick={() => handleResolveAlert(alert.id)} style={{
                          padding: "8px 10px", borderRadius: 10, border: "none", background: T.yellow,
                          color: T.bg, fontWeight: 700, cursor: "pointer", fontSize: 12,
                        }}>Resolve</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

function severityColor(severity) {
  if (severity === "high") return T.red;
  if (severity === "medium") return T.amber;
  return T.green;
}