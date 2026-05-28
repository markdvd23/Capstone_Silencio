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

  return (
    <DashboardLayout>
      <TopBar title="Analytics" subtitle="Violation trends for evidence-based library management" />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
        <Card>
          <SectionTitle>Violations by hour</SectionTitle>
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byHour} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                <XAxis dataKey="h" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, background: T.card2, fontSize: 12 }} cursor={{ fill: "#ffffff08" }} />
                <Bar dataKey="v" radius={[6, 6, 0, 0]}>
                  {byHour.map((e, i) => <Cell key={i} fill={e.v >= 18 ? T.red : T.yellow} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <SectionTitle>Violations by day</SectionTitle>
          <div style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byDay} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                <XAxis dataKey="d" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 10, border: `1px solid ${T.line}`, background: T.card2, fontSize: 12 }} cursor={{ fill: "#ffffff08" }} />
                <Bar dataKey="v" radius={[6, 6, 0, 0]} fill={T.yellowDeep} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card>
        <SectionTitle right={
          <button onClick={exportCSV} style={{
            padding: "8px 14px", borderRadius: 11, background: T.yellow, color: T.bg,
            fontSize: 12, fontWeight: 700, border: "none", cursor: "pointer",
          }}>Export CSV</button>
        }>Top offending tables</SectionTitle>
        {byTable.map((t, i) => {
          const max = byTable[0].v;
          return (
            <div key={t.t} style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                <span style={{ fontWeight: 600 }}>{i + 1}. {t.t}</span>
                <span style={{ color: T.inkSoft }}>{t.v} violations</span>
              </div>
              <div style={{ height: 9, background: "#232328", borderRadius: 9 }}>
                <div style={{ width: (t.v / max) * 100 + "%", height: "100%", background: i === 0 ? T.red : T.yellowDeep, borderRadius: 9 }} />
              </div>
            </div>
          );
        })}
      </Card>
    </DashboardLayout>
  );
}
