import { useState } from "react";
import DashboardLayout, { Card, TopBar } from "../components/DashboardLayout";
import { T } from "../theme/tokens";
import { initialViolations, fmtTime, fmtDur } from "../data/mockData";

export default function Alerts() {
  const [violations, setViolations] = useState(initialViolations);
  const [tab, setTab] = useState("active");

  const ack = (key) => setViolations((vs) => vs.map((v) => (v.key === key ? { ...v, ack: true } : v)));

  const active = violations.filter((v) => !v.ack);
  const resolved = violations.filter((v) => v.ack);
  const list = tab === "active" ? active : resolved;

  return (
    <DashboardLayout activeAlerts={active.length}>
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
        <CustomTopBar />

        {/* Tabs */}
        <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
          {[["active", "Active", active.length], ["resolved", "Resolved", resolved.length]].map(([id, lbl, c]) => (
            <button key={id} onClick={() => setTab(id)} className="al-tab" style={{
              padding: "10px 18px", borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: "pointer",
              background: tab === id ? T.yellow : T.card, color: tab === id ? T.bg : T.inkSoft,
              border: `1px solid ${tab === id ? T.yellow : T.line}`,
            }}>{lbl} · {c}</button>
          ))}
        </div>

        <div className="al-list" key={tab} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {list.length === 0 && (
            <div className="al-card" style={{
              background: T.card, borderRadius: 20, padding: 40,
              border: `1px solid ${T.line}`, textAlign: "center", color: T.inkFaint
            }}>No {tab} alerts 🎉</div>
          )}
          {list.map((v) => (
            <div key={v.key} className="al-card" style={{
              background: T.card, borderRadius: 20, padding: 18,
              border: `1px solid ${T.line}`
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
                    <span style={{ background: T.redDim, color: T.red, fontSize: 12, fontWeight: 700, padding: "2px 9px", borderRadius: 8 }}>{v.dba} dBA</span>
                  </div>
                  <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 4 }}>
                    {fmtTime(v.ago)} · sustained {fmtDur(v.dur)} · {v.node}
                  </div>
                </div>
                {!v.ack ? (
                  <button className="al-ack-btn" onClick={() => ack(v.key)} style={{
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
            </div>
          ))}
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar() {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Alerts</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Respond to noise violations and track resolution</p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span className="al-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: T.green, display: "inline-block" }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}