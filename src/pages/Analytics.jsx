import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from "recharts";
import DashboardLayout, { Card, SectionTitle, TopBar } from "../components/DashboardLayout";
import { T } from "../theme/tokens";
import { byHour, byDay, byTable, initialViolations } from "../data/mockData";

export default function Analytics() {
  const exportCSV = () => {
    const rows = [["Key", "Node", "Table", "Zone", "dBA", "Duration(s)", "Status"]];
    initialViolations.forEach((v) => rows.push([v.key, v.node, v.table, v.zone, v.dba, v.dur, v.ack ? "Resolved" : "Active"]));
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "silencio_violations.csv"; a.click();
  };

  const maxTable = byTable[0].v;

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes growBar { from { width: 0; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }

        .an-page { animation: fadeOnly .5s ease both; position: relative; }
        .an-stagger > * { animation: fadeOnly .5s ease both; }
        .an-stagger > *:nth-child(1) { animation-delay: .04s; }
        .an-stagger > *:nth-child(2) { animation-delay: .14s; }
        .an-stagger > *:nth-child(3) { animation-delay: .24s; }

        .an-card {
          transition: transform .18s ease, border-color .18s ease, box-shadow .2s ease;
        }
        .an-card:hover {
          transform: translateY(-1px);
          border-color: rgba(255, 212, 0, 0.18);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
        }

        .an-export {
          transition: transform .15s ease, box-shadow .2s ease;
        }
        .an-export:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }

        .an-bar-fill {
          animation: growBar .8s cubic-bezier(.2,.7,.3,1) both;
          transition: width .4s ease;
        }
        .an-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .an-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .an-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .an-content { position: relative; z-index: 1; }
      `}</style>

      <div className="an-wave-wrap">
        <svg className="an-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="an-page an-content">
        <CustomTopBar />

        <div className="an-stagger" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Violations by hour</SectionTitle>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byHour} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                  <XAxis dataKey="h" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 10, border: `1px solid ${T.line2}`, background: T.card2, fontSize: 12, color: T.ink }}
                    cursor={{ fill: "#ffffff08" }}
                  />
                  <Bar dataKey="v" radius={[6, 6, 0, 0]} animationDuration={900}>
                    {byHour.map((e, i) => <Cell key={i} fill={e.v >= 18 ? T.red : T.yellow} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Violations by day</SectionTitle>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byDay} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                  <XAxis dataKey="d" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 10, border: `1px solid ${T.line2}`, background: T.card2, fontSize: 12, color: T.ink }}
                    cursor={{ fill: "#ffffff08" }}
                  />
                  <Bar dataKey="v" radius={[6, 6, 0, 0]} fill={T.yellowDeep} animationDuration={900} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="an-stagger">
          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle right={
              <button className="an-export" onClick={exportCSV} style={{
                padding: "8px 14px", borderRadius: 11, background: T.yellow, color: T.bg,
                fontSize: 12, fontWeight: 700, border: "none", cursor: "pointer",
              }}>Export CSV</button>
            }>Top offending tables</SectionTitle>
            {byTable.map((t, i) => (
              <div key={t.t} style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                  <span style={{ fontWeight: 600 }}>{i + 1}. {t.t}</span>
                  <span style={{ color: T.inkSoft }}>{t.v} violations</span>
                </div>
                <div style={{ height: 9, background: "#232328", borderRadius: 9, overflow: "hidden" }}>
                  <div className="an-bar-fill" style={{
                    width: (t.v / maxTable) * 100 + "%", height: "100%",
                    background: i === 0 ? T.red : T.yellowDeep, borderRadius: 9,
                    animationDelay: `${0.3 + i * 0.08}s`,
                  }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar() {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Analytics</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Violation trends for evidence-based library management</p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span className="an-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: T.green, display: "inline-block" }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}