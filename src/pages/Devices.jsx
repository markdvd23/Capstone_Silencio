import { useState } from "react";
import DashboardLayout, { Card, TopBar } from "../components/DashboardLayout";
import { T, batteryColor } from "../theme/tokens";
import { seedNodes, fmtTime } from "../data/mockData";

export default function Devices() {
  const [nodes] = useState(seedNodes);

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes growBar { from { width: 0; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes statusPulse {
          0%, 100% { opacity: 1; }
          50%      { opacity: .55; }
        }

        .dv-page { animation: fadeOnly .5s ease both; position: relative; }
        .dv-card { animation: fadeOnly .45s ease both; animation-delay: .08s; }

        .dv-rows > * { animation: slideUp .35s ease both; }
        .dv-rows > *:nth-child(1) { animation-delay: .12s; }
        .dv-rows > *:nth-child(2) { animation-delay: .16s; }
        .dv-rows > *:nth-child(3) { animation-delay: .20s; }
        .dv-rows > *:nth-child(4) { animation-delay: .24s; }
        .dv-rows > *:nth-child(5) { animation-delay: .28s; }
        .dv-rows > *:nth-child(6) { animation-delay: .32s; }
        .dv-rows > *:nth-child(7) { animation-delay: .36s; }
        .dv-rows > *:nth-child(8) { animation-delay: .40s; }
        .dv-rows > *:nth-child(9) { animation-delay: .44s; }
        .dv-rows > *:nth-child(10) { animation-delay: .48s; }
        .dv-rows > *:nth-child(11) { animation-delay: .52s; }
        .dv-rows > *:nth-child(12) { animation-delay: .56s; }

        .dv-row {
          transition: background .15s ease;
        }
        .dv-row:hover { background: rgba(255, 212, 0, 0.04); }

        .dv-bat-fill {
          animation: growBar .8s cubic-bezier(.2,.7,.3,1) both;
          transition: width .4s ease;
        }
        .dv-status-dot.online { animation: dotPulse 2.2s ease-in-out infinite; }
        .dv-status-dot.offline { animation: statusPulse 2.5s ease-in-out infinite; }
        .dv-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .dv-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .dv-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .dv-content { position: relative; z-index: 1; }
      `}</style>

      <div className="dv-wave-wrap">
        <svg className="dv-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="dv-page dv-content">
        <CustomTopBar online={nodes.filter(n => n.online).length} total={nodes.length} />

        <div className="dv-card" style={{
          background: T.card, borderRadius: 20, padding: 0,
          border: `1px solid ${T.line}`, overflow: "hidden"
        }}>
          <div style={{
            display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr",
            padding: "14px 22px", borderBottom: `1px solid ${T.line}`,
            fontSize: 11, color: T.inkFaint, fontWeight: 600, letterSpacing: "0.5px",
            background: T.bg2,
          }}>
            <span>NODE</span><span>TABLE</span><span>ZONE</span><span>BATTERY</span><span>LAST SEEN</span><span>STATUS</span>
          </div>
          <div className="dv-rows">
            {nodes.map((n, i) => (
              <div key={n.id} className="dv-row" style={{
                display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr",
                padding: "15px 22px",
                borderBottom: i < nodes.length - 1 ? `1px solid ${T.line}` : "none",
                fontSize: 14, alignItems: "center",
              }}>
                <span style={{ fontWeight: 600 }}>{n.id}</span>
                <span>{n.table}</span>
                <span style={{ color: T.inkSoft, fontSize: 13 }}>{n.zone}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ width: 62, height: 8, background: "#232328", borderRadius: 8, overflow: "hidden", display: "inline-block" }}>
                    <span className="dv-bat-fill" style={{
                      display: "block",
                      width: (n.online ? n.battery : 0) + "%",
                      height: "100%",
                      background: batteryColor(n.battery),
                      animationDelay: `${0.3 + i * 0.04}s`,
                    }} />
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: n.online ? batteryColor(n.battery) : T.inkFaint }}>
                    {n.online ? n.battery + "%" : "—"}
                  </span>
                </span>
                <span style={{ color: T.inkSoft, fontSize: 13 }}>{n.online ? "just now" : "42 min ago"}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: n.online ? T.green : T.inkFaint }}>
                  <span className={`dv-status-dot ${n.online ? "online" : "offline"}`}
                    style={{ width: 8, height: 8, borderRadius: "50%", background: n.online ? T.green : T.off, display: "inline-block" }} />
                  {n.online ? "Online" : "Offline"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar({ online, total }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Devices</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
          Sensor node health, battery, and connectivity · <span style={{ color: T.green, fontWeight: 600 }}>{online}</span> of {total} online
        </p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span className="dv-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: T.green, display: "inline-block" }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}