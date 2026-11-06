import Sidebar from "./Sidebar";
import { T } from "../theme/tokens";

export function Card({ children, style }) {
  return (
    <div style={{
      background: T.card, borderRadius: 20, padding: 22,
      border: `1px solid ${T.line}`, ...style,
    }}>{children}</div>
  );
}

export function SectionTitle({ children, right }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
      <h3 style={{ fontSize: 16, fontWeight: 600, color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>{children}</h3>
      {right}
    </div>
  );
}

export function TopBar({ title, subtitle }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>{title}</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>{subtitle}</p>
      </div>
      <div style={{
        display: "flex", alignItems: "center", gap: 8, background: T.card,
        border: `1px solid ${T.line}`, borderRadius: 13, padding: "9px 14px",
        fontSize: 12, color: T.inkSoft,
      }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: T.green }} />
        System Live · 02:14 PM
      </div>
    </div>
  );
}

// Wraps every dashboard page: sidebar on the left, page content on the right.
export default function DashboardLayout({ children, activeAlerts }) {
  return (
    <div style={{ display: "flex", minHeight: "100vh", background: T.bg, color: T.ink, fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>
      <Sidebar activeAlerts={activeAlerts} />
      <div style={{ flex: 1, padding: "32px 38px", maxWidth: 1320, width: "100%" }}>
        {children}
      </div>
    </div>
  );
}
