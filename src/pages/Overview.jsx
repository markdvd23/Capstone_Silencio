import { useState } from "react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { useNavigate } from "react-router-dom";
import DashboardLayout, { Card, SectionTitle, TopBar } from "../components/DashboardLayout";
import { T, STATUS_META, statusOf } from "../theme/tokens";
import { seedNodes, initialViolations, liveTrend } from "../data/mockData";

export default function Overview() {
  const navigate = useNavigate();
  const [nodes] = useState(seedNodes);
  const violations = initialViolations;
  const active = violations.filter((v) => !v.ack);
  const online = nodes.filter((n) => n.online).length;

  const counts = nodes.reduce((a, n) => {
    const s = statusOf(n); a[s] = (a[s] || 0) + 1; return a;
  }, {});
  const mix = [
    ["quiet", counts.quiet || 0], ["moderate", counts.moderate || 0],
    ["violation", counts.violation || 0], ["offline", counts.offline || 0],
  ];

  return (
    <DashboardLayout activeAlerts={active.length}>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes pulseBreath { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.03); } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }

        .ov-page { animation: fadeOnly .5s ease both; position: relative; }
        .ov-stagger > * { animation: fadeOnly .5s ease both; }
        .ov-stagger > *:nth-child(1) { animation-delay: .04s; }
        .ov-stagger > *:nth-child(2) { animation-delay: .12s; }
        .ov-stagger > *:nth-child(3) { animation-delay: .20s; }

        .ov-card {
          transition: transform .18s ease, border-color .18s ease, box-shadow .2s ease;
        }
        .ov-card:hover {
          transform: translateY(-1px);
          border-color: rgba(255, 212, 0, 0.18);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
        }
        .ov-hero-number { animation: pulseBreath 3.2s ease-in-out infinite; display: inline-block; transform-origin: left center; }
        .ov-dot { animation: dotPulse 1.8s ease-in-out infinite; }
        .ov-cta {
          transition: transform .15s ease, box-shadow .2s ease;
        }
        .ov-cta:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }

        .ov-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 70px;
          pointer-events: none; overflow: hidden; opacity: .50; z-index: 0;
        }
        .ov-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 4px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 10px rgba(255, 212, 0, 0.3));
        }
        .ov-content { position: relative; z-index: 1; }
      `}</style>

      {/* ambient page-bottom waveform */}
      <div className="ov-wave-wrap">
        <svg className="ov-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="ov-page ov-content">
        <CustomTopBar />

        {/* HERO */}
        <div className="ov-stagger" style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, marginBottom: 16 }}>
          <div className="ov-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`, position: "relative", overflow: "hidden"
          }}>
            <div style={{ fontSize: 11, color: T.yellow, fontWeight: 700, letterSpacing: "1.5px", fontFamily: "Space Grotesk" }}>LIVE — LOUDEST TABLE</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 30 }}>
              <div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
                  <span className="ov-hero-number" style={{ fontSize: 64, fontWeight: 700, color: T.red, fontFamily: "Space Grotesk", lineHeight: 1 }}>61</span>
                  <span style={{ fontSize: 20, color: T.inkSoft }}>dBA</span>
                </div>
                <div style={{ fontSize: 14, color: T.ink, marginTop: 10 }}>Table T-12 · Reading Area</div>
                <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 2 }}>16 dBA over threshold</div>
              </div>
              <div style={{ flex: 1, height: 130 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={liveTrend} margin={{ top: 8, right: 6, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="ov" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={T.red} stopOpacity={0.4} />
                        <stop offset="100%" stopColor={T.red} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                    <XAxis dataKey="t" hide />
                    <YAxis domain={[20, 70]} tick={{ fontSize: 10, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, background: T.card2, fontSize: 12 }} />
                    <Area type="monotone" dataKey="dba" stroke={T.red} strokeWidth={2.5} fill="url(#ov)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* STATUS MIX */}
          <div className="ov-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Status mix</SectionTitle>
            {mix.map(([s, c]) => {
              const m = STATUS_META[s]; const pct = Math.round((c / nodes.length) * 100);
              return (
                <div key={s} style={{ marginBottom: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 6 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 8, color: T.ink }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: m.color }} />{m.label}
                    </span>
                    <span style={{ fontWeight: 700 }}>{c}</span>
                  </div>
                  <div style={{ height: 7, background: "#232328", borderRadius: 7, overflow: "hidden" }}>
                    <div style={{ width: pct + "%", height: "100%", background: m.color, borderRadius: 7,
                      transition: "width .4s ease" }} />
                  </div>
                </div>
              );
            })}
            <button className="ov-cta" onClick={() => navigate("/floor-map")} style={{
              width: "100%", marginTop: 8, padding: 12, borderRadius: 13, border: "none",
              background: T.yellow, color: T.bg, fontWeight: 700, fontSize: 13, cursor: "pointer",
            }}>Open floor map →</button>
          </div>
        </div>

        {/* METRIC TILES */}
        <div className="ov-stagger" style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 16 }}>
          <Metric label="Active violations" value={active.length} trend="needs attention" accent={T.red} />
          <Metric label="Nodes online" value={`${online} / ${nodes.length}`} trend="1 low battery" accent={T.ink} />
          <Metric label="Avg. response" value="24s" trend="down from 3-5 min" accent={T.green} />
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar() {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Overview</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Real-time noise monitoring across the library</p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span className="ov-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: T.green, display: "inline-block" }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}

function Metric({ label, value, trend, accent }) {
  return (
    <div className="ov-card" style={{
      background: T.card, borderRadius: 20, padding: 20,
      border: `1px solid ${T.line}`
    }}>
      <div style={{ fontSize: 13, color: T.inkSoft, fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 30, fontWeight: 700, color: accent, fontFamily: "Space Grotesk", marginTop: 10 }}>{value}</div>
      <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 6 }}>{trend}</div>
    </div>
  );
}