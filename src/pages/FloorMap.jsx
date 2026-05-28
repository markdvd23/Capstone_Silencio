import { useState } from "react";
import DashboardLayout, { Card, TopBar } from "../components/DashboardLayout";
import { T, STATUS_META, statusOf, batteryColor } from "../theme/tokens";
import { seedNodes } from "../data/mockData";

// Floor positions for the dark layout (matches the design grid).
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
      <TopBar title="Floor Map" subtitle="Live acoustic monitoring · 2nd floor reading hall" />
      <div style={{ display: "grid", gridTemplateColumns: selNode ? "1fr 320px" : "1fr", gap: 16 }}>
        <Card style={{ padding: 26 }}>
          <div style={{ display: "flex", gap: 18, marginBottom: 18, flexWrap: "wrap" }}>
            {["quiet", "moderate", "violation", "offline"].map((s) => (
              <span key={s} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, color: T.inkSoft }}>
                <span style={{ width: 10, height: 10, borderRadius: "50%", background: STATUS_META[s].color }} />
                {STATUS_META[s].label}
              </span>
            ))}
          </div>
          <div style={{ background: T.bg2, borderRadius: 16, padding: 18, border: `1px solid ${T.line2}`, position: "relative", minHeight: 600 }}>
            {nodes.map((n) => {
              const [x, y] = POS[n.table] || [0, 0];
              const st = statusOf(n); const m = STATUS_META[st];
              const isSel = sel === n.table;
              return (
                <button key={n.id} onClick={() => setSel(isSel ? null : n.table)}
                  style={{
                    position: "absolute", left: x, top: y, width: 120, height: 86,
                    borderRadius: 14, cursor: "pointer", textAlign: "left", padding: 14,
                    background: n.online ? "#1a1a1f" : "#161619",
                    border: `${st === "violation" ? 2 : 1.3}px solid ${isSel ? T.ink : m.color}`,
                    boxShadow: st === "violation" ? `0 0 24px ${m.color}55` : "none",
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
        </Card>

        {selNode && (
          <Card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ fontSize: 20, fontWeight: 700, fontFamily: "Space Grotesk" }}>{selNode.table}</h3>
              <button onClick={() => setSel(null)} style={{ color: T.inkFaint, fontSize: 20, background: "none", border: "none", cursor: "pointer" }}>×</button>
            </div>
            <div style={{ fontSize: 13, color: T.inkSoft, marginBottom: 14 }}>{selNode.zone} · {selNode.id}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Stat label="Current" value={selNode.online ? selNode.dba : "—"} unit="dBA" color={STATUS_META[statusOf(selNode)].color} />
              <Stat label="Battery" value={selNode.battery} unit="%" color={batteryColor(selNode.battery)} />
            </div>
          </Card>
        )}
      </div>
    </DashboardLayout>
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
