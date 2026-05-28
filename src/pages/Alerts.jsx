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
      <TopBar title="Alerts" subtitle="Respond to noise violations and track resolution" />
      <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
        {[["active", "Active", active.length], ["resolved", "Resolved", resolved.length]].map(([id, lbl, c]) => (
          <button key={id} onClick={() => setTab(id)} style={{
            padding: "10px 18px", borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: "pointer",
            background: tab === id ? T.yellow : T.card, color: tab === id ? T.bg : T.inkSoft,
            border: `1px solid ${tab === id ? T.yellow : T.line}`,
          }}>{lbl} · {c}</button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {list.length === 0 && (
          <Card style={{ textAlign: "center", padding: 40, color: T.inkFaint }}>No {tab} alerts 🎉</Card>
        )}
        {list.map((v) => (
          <Card key={v.key} style={{ padding: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <div style={{
                width: 46, height: 46, borderRadius: 13, flexShrink: 0,
                background: v.ack ? T.greenDim : T.redDim,
                display: "flex", alignItems: "center", justifyContent: "center",
                boxShadow: v.ack ? "none" : `0 0 20px ${T.red}44`,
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
                <button onClick={() => ack(v.key)} style={{
                  padding: "10px 18px", borderRadius: 12, background: T.yellow,
                  color: T.bg, fontWeight: 700, fontSize: 13, border: "none", cursor: "pointer", flexShrink: 0,
                }}>Acknowledge</button>
              ) : (
                <span style={{ fontSize: 12, color: T.green, fontWeight: 600, flexShrink: 0 }}>✓ Resolved</span>
              )}
            </div>
          </Card>
        ))}
      </div>
    </DashboardLayout>
  );
}
