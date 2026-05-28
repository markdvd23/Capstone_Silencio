import { useState } from "react";
import DashboardLayout, { Card, TopBar } from "../components/DashboardLayout";
import { T, batteryColor } from "../theme/tokens";
import { seedNodes, fmtTime } from "../data/mockData";

export default function Devices() {
  const [nodes] = useState(seedNodes);
  return (
    <DashboardLayout>
      <TopBar title="Devices" subtitle="Sensor node health, battery, and connectivity" />
      <Card style={{ padding: 0, overflow: "hidden" }}>
        <div style={{
          display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr",
          padding: "14px 22px", borderBottom: `1px solid ${T.line}`,
          fontSize: 11, color: T.inkFaint, fontWeight: 600, letterSpacing: "0.5px",
        }}>
          <span>NODE</span><span>TABLE</span><span>ZONE</span><span>BATTERY</span><span>LAST SEEN</span><span>STATUS</span>
        </div>
        {nodes.map((n) => (
          <div key={n.id} style={{
            display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr",
            padding: "15px 22px", borderBottom: `1px solid ${T.line}`, fontSize: 14, alignItems: "center",
          }}>
            <span style={{ fontWeight: 600 }}>{n.id}</span>
            <span>{n.table}</span>
            <span style={{ color: T.inkSoft, fontSize: 13 }}>{n.zone}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 62, height: 8, background: "#232328", borderRadius: 8, overflow: "hidden", display: "inline-block" }}>
                <span style={{ display: "block", width: (n.online ? n.battery : 0) + "%", height: "100%", background: batteryColor(n.battery) }} />
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: n.online ? batteryColor(n.battery) : T.inkFaint }}>
                {n.online ? n.battery + "%" : "—"}
              </span>
            </span>
            <span style={{ color: T.inkSoft, fontSize: 13 }}>{n.online ? "just now" : "42 min ago"}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: n.online ? T.green : T.inkFaint }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: n.online ? T.green : T.off }} />
              {n.online ? "Online" : "Offline"}
            </span>
          </div>
        ))}
      </Card>
    </DashboardLayout>
  );
}
