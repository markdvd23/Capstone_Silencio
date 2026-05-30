import { useState } from "react";
import DashboardLayout, { Card, TopBar } from "../components/DashboardLayout";
import { T, STATUS_META, statusOf, batteryColor } from "../theme/tokens";
import { seedNodes } from "../data/mockData";

const POS = {
  "T-01": [70, 90], "T-02": [230, 90], "T-03": [390, 90],
  "T-11": [70, 210], "T-04": [230, 210], "T-05": [390, 210],
  "T-06": [70, 360], "T-12": [230, 360], "T-09": [390, 360],
  "T-07": [70, 480], "T-08": [230, 480], "T-10": [390, 480],
};

export default function FloorMap() {
  const [nodes] = useState(seedNodes);
  const [sel, setSel] = useState(null);
  const selNode = nodes.find((n) => n.table === sel);

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideInRight { from { opacity: 0; transform: translateX(12px); } to { opacity: 1; transform: none; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes violationPulse {
          0%, 100% { box-shadow: 0 0 20px rgba(255, 77, 79, 0.30); }
          50%      { box-shadow: 0 0 28px rgba(255, 77, 79, 0.55); }
        }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes eq { 0%,100% { transform: scaleY(0.4); } 50% { transform: scaleY(1); } }

        .fm-page { animation: fadeOnly .5s ease both; position: relative; }

        .fm-tile {
          transition: transform .15s ease, border-color .15s ease, box-shadow .2s ease;
        }
        .fm-tile:hover:not(.fm-selected) {
          transform: translateY(-2px);
          border-color: rgba(255, 212, 0, 0.5);
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
        }
        .fm-tile.fm-violation {
          animation: violationPulse 2.4s ease-in-out infinite;
        }
        .fm-selected {
          box-shadow: 0 0 0 2px ${T.yellow}, 0 0 22px rgba(255, 212, 0, 0.35) !important;
          transform: translateY(-2px);
        }
        .fm-detail { animation: slideInRight .28s ease both; }
        .fm-close { transition: color .15s ease, transform .15s ease; }
        .fm-close:hover { color: ${T.ink}; transform: scale(1.1); }
        .fm-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .fm-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .fm-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .fm-content { position: relative; z-index: 1; }

        .fm-eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 11px; }
        .fm-eq span {
          display: inline-block; width: 2px; height: 100%;
          background: currentColor; border-radius: 1px;
          transform-origin: bottom; animation: eq 1.2s ease-in-out infinite;
        }
        .fm-eq span:nth-child(2) { animation-delay: .15s; }
        .fm-eq span:nth-child(3) { animation-delay: .30s; }
        .fm-eq span:nth-child(4) { animation-delay: .45s; }
      `}</style>

      <div className="fm-wave-wrap">
        <svg className="fm-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="fm-page fm-content">
        <CustomTopBar />

        <div style={{ display: "grid", gridTemplateColumns: selNode ? "1fr 320px" : "1fr", gap: 16 }}>
          <div style={{
            background: T.card, borderRadius: 20, padding: 26,
            border: `1px solid ${T.line}`
          }}>
            {/* Legend with EQ chips */}
            <div style={{ display: "flex", gap: 18, marginBottom: 18, flexWrap: "wrap" }}>
              {["quiet", "moderate", "violation", "offline"].map((s) => (
                <span key={s} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, color: T.inkSoft }}>
                  <span className="fm-eq" style={{ color: STATUS_META[s].color }}>
                    <span /><span /><span /><span />
                  </span>
                  {STATUS_META[s].label}
                </span>
              ))}
            </div>

            <div style={{ background: T.bg2, borderRadius: 16, padding: 18,
              border: `1px solid ${T.line2}`, position: "relative", minHeight: 600 }}>
              {nodes.map((n) => {
                const [x, y] = POS[n.table] || [0, 0];
                const st = statusOf(n); const m = STATUS_META[st];
                const isSel = sel === n.table;
                return (
                  <button key={n.id}
                    onClick={() => setSel(isSel ? null : n.table)}
                    className={`fm-tile${st === "violation" ? " fm-violation" : ""}${isSel ? " fm-selected" : ""}`}
                    style={{
                      position: "absolute", left: x, top: y, width: 120, height: 86,
                      borderRadius: 14, cursor: "pointer", textAlign: "left", padding: 14,
                      background: n.online ? "#1a1a1f" : "#161619",
                      border: `${st === "violation" ? 2 : 1.3}px solid ${m.color}`,
                      color: T.ink,
                    }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 10, height: 10, borderRadius: "50%", background: m.color }} />
                      <span style={{ fontWeight: 700, fontFamily: "Space Grotesk" }}>{n.table}</span>
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: m.color, fontFamily: "Space Grotesk", marginTop: 8 }}>
                      {n.online ? n.dba : "—"}
                    </div>
                    <div style={{ fontSize: 10, color: T.inkFaint }}>{n.online ? "dBA" : "offline"}</div>
                  </button>
                );
              })}
            </div>
            <p style={{ fontSize: 12, color: T.inkFaint, marginTop: 12, textAlign: "center" }}>
              Click any table to inspect live readings
            </p>
          </div>

          {selNode && (
            <div className="fm-detail" style={{
              background: T.card, borderRadius: 20, padding: 22,
              border: `1px solid ${T.line}`
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ fontSize: 20, fontWeight: 700, fontFamily: "Space Grotesk" }}>{selNode.table}</h3>
                <button className="fm-close" onClick={() => setSel(null)}
                  style={{ color: T.inkFaint, fontSize: 22, background: "none", border: "none", cursor: "pointer" }}>×</button>
              </div>
              <div style={{ fontSize: 13, color: T.inkSoft, marginBottom: 14 }}>{selNode.zone} · {selNode.id}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Stat label="Current" value={selNode.online ? selNode.dba : "—"} unit="dBA" color={STATUS_META[statusOf(selNode)].color} />
                <Stat label="Battery" value={selNode.battery} unit="%" color={batteryColor(selNode.battery)} />
              </div>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar() {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Floor Map</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Live acoustic monitoring · 2nd floor reading hall</p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span className="fm-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: T.green, display: "inline-block" }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}

function Stat({ label, value, unit, color }) {
  return (
    <div style={{ background: T.bg2, borderRadius: 12, padding: "12px 14px" }}>
      <div style={{ fontSize: 11, color: T.inkFaint }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color, fontFamily: "Space Grotesk" }}>
        {value}<span style={{ fontSize: 12 }}> {unit}</span>
      </div>
    </div>
  );
}