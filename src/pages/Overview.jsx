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
      <TopBar title="Overview" subtitle="Real-time noise monitoring across the library" />

      {/* HERO */}
      <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, marginBottom: 16 }}>
        <Card style={{ position: "relative", overflow: "hidden" }}>
          <div style={{ fontSize: 11, color: T.yellow, fontWeight: 700, letterSpacing: "1.5px", fontFamily: "Space Grotesk" }}>LIVE — LOUDEST TABLE</div>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 30 }}>
            <div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
                <span style={{ fontSize: 64, fontWeight: 700, color: T.red, fontFamily: "Space Grotesk", lineHeight: 1 }}>61</span>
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
        </Card>

        {/* STATUS MIX */}
        <Card>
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
                <div style={{ height: 7, background: "#232328", borderRadius: 7 }}>
                  <div style={{ width: pct + "%", height: "100%", background: m.color, borderRadius: 7 }} />
                </div>
              </div>
            );
          })}
          <button onClick={() => navigate("/floor-map")} style={{
            width: "100%", marginTop: 8, padding: 12, borderRadius: 13, border: "none",
            background: T.yellow, color: T.bg, fontWeight: 700, fontSize: 13, cursor: "pointer",
          }}>Open floor map →</button>
        </Card>
      </div>

      {/* METRIC TILES */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 16 }}>
        <Metric label="Active violations" value={active.length} trend="needs attention" accent={T.red} />
        <Metric label="Nodes online" value={`${online} / ${nodes.length}`} trend="1 low battery" accent={T.ink} />
        <Metric label="Avg. response" value="24s" trend="down from 3-5 min" accent={T.green} />
      </div>
    </DashboardLayout>
  );
}

function Metric({ label, value, trend, accent }) {
  return (
    <Card style={{ padding: 20 }}>
      <div style={{ fontSize: 13, color: T.inkSoft, fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 30, fontWeight: 700, color: accent, fontFamily: "Space Grotesk", marginTop: 10 }}>{value}</div>
      <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 6 }}>{trend}</div>
    </Card>
  );
}
