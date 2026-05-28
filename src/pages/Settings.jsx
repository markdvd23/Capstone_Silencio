import { useState } from "react";
import DashboardLayout, { Card, SectionTitle, TopBar } from "../components/DashboardLayout";
import { T } from "../theme/tokens";

const ROLES = [
  ["Super Admin", "J. Nanoy", "Full access · manage users, thresholds, data"],
  ["Library Admin", "V. Ambong", "Configure thresholds, view & export analytics"],
  ["Staff", "L. Fernandez, M. Hernandez", "Monitor map, acknowledge alerts"],
];
const AUDIT = [
  ["J. Nanoy", "Changed Silent Study threshold 45 → 43 dBA", "2h ago"],
  ["V. Ambong", "Exported violation report (CSV)", "5h ago"],
  ["J. Nanoy", "Added Staff user: M. Hernandez", "1d ago"],
  ["V. Ambong", "Adjusted alert sensitivity to 600ms", "2d ago"],
];

export default function Settings() {
  const [threshold, setThreshold] = useState(43);
  const [sensitivity, setSensitivity] = useState(600);

  return (
    <DashboardLayout>
      <TopBar title="Settings" subtitle="Thresholds, access control, and activity log" />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <Card>
          <SectionTitle>Noise threshold</SectionTitle>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: 42, fontWeight: 700, color: T.yellow, fontFamily: "Space Grotesk" }}>{threshold}</span>
            <span style={{ color: T.inkFaint, fontSize: 15 }}>dBA</span>
          </div>
          <input type="range" min="35" max="60" value={threshold}
            onChange={(e) => setThreshold(+e.target.value)}
            style={{ width: "100%", marginTop: 14, accentColor: T.yellow }} />
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: T.inkFaint, marginTop: 4 }}>
            <span>35 (strict)</span><span>WHO silent: 40-45</span><span>60 (lax)</span>
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, margin: "22px 0 8px" }}>Alert sensitivity (sustained exceedance)</div>
          <div style={{ display: "flex", gap: 8 }}>
            {[400, 600, 800].map((s) => (
              <button key={s} onClick={() => setSensitivity(s)} style={{
                flex: 1, padding: 10, borderRadius: 11, fontSize: 13, fontWeight: 600, cursor: "pointer",
                background: sensitivity === s ? T.yellow : "#202024",
                color: sensitivity === s ? T.bg : T.inkSoft,
                border: `1px solid ${sensitivity === s ? T.yellow : T.line}`,
              }}>{s}ms</button>
            ))}
          </div>
        </Card>

        <Card>
          <SectionTitle>Role-based access</SectionTitle>
          {ROLES.map(([role, who, perm]) => (
            <div key={role} style={{ background: "#1d1d22", borderRadius: 13, padding: "14px 16px", marginBottom: 12, border: `1px solid ${T.line}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{role}</span>
                <span style={{ fontSize: 12, color: T.inkSoft }}>{who}</span>
              </div>
              <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 5 }}>{perm}</div>
            </div>
          ))}
        </Card>

        <Card style={{ gridColumn: "1 / -1" }}>
          <SectionTitle right={<span style={{ fontSize: 12, color: T.inkFaint }}>last 4 actions</span>}>Admin activity log</SectionTitle>
          {AUDIT.map(([who, act, ago], i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 0", borderBottom: i < AUDIT.length - 1 ? `1px solid ${T.line}` : "none" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: "#2a2510", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={T.yellow} strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 8v4l3 2" /></svg>
              </div>
              <div style={{ flex: 1, fontSize: 13 }}><b>{who}</b> · {act}</div>
              <span style={{ fontSize: 12, color: T.inkFaint }}>{ago}</span>
            </div>
          ))}
        </Card>
      </div>
    </DashboardLayout>
  );
}
