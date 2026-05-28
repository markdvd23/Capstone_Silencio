import { Link, useLocation } from "react-router-dom";
import { T } from "../theme/tokens";

const NAV = [
  { to: "/overview", id: "overview", label: "Overview" },
  { to: "/floor-map", id: "floor", label: "Floor Map" },
  { to: "/alerts", id: "alerts", label: "Alerts" },
  { to: "/analytics", id: "analytics", label: "Analytics" },
  { to: "/devices", id: "nodes", label: "Devices" },
  { to: "/settings", id: "settings", label: "Settings" },
];

const ICON = {
  overview: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
  floor: "M9 3L3 6v15l6-3 6 3 6-3V3l-6 3-6-3zm0 0v15m6-12v15",
  alerts: "M12 22a2 2 0 002-2h-4a2 2 0 002 2zm6-6V11a6 6 0 00-5-5.9V4a1 1 0 10-2 0v1.1A6 6 0 006 11v5l-2 2v1h16v-1l-2-2z",
  analytics: "M5 21V9m7 12V3m7 18v-7",
  nodes: "M4 4h16v12H4V4zm6 16h4m-2-4v4",
  settings: "M12 8a4 4 0 100 8 4 4 0 000-8z",
};

export default function Sidebar({ activeAlerts = 2 }) {
  const loc = useLocation();
  return (
    <div style={{
      width: 236, background: T.bg2, borderRight: `1px solid ${T.line}`,
      display: "flex", flexDirection: "column", padding: "24px 16px",
      position: "sticky", top: 0, height: "100vh",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "0 8px 26px" }}>
        <div style={{
          width: 34, height: 34, borderRadius: 9, background: T.yellow,
          display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
        }}>
          <span style={{ color: T.bg, fontWeight: 700, fontSize: 13, fontFamily: "Space Grotesk, sans-serif" }}>T·I·P</span>
        </div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 18, lineHeight: 1, fontFamily: "Space Grotesk, sans-serif" }}>Silencio</div>
          <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 3 }}>T.I.P. QC Library</div>
        </div>
      </div>

      <nav style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
        {NAV.map((n) => {
          const active = loc.pathname === n.to;
          return (
            <Link key={n.id} to={n.to} style={{
              display: "flex", alignItems: "center", gap: 12, padding: "11px 14px",
              borderRadius: 13, textDecoration: "none",
              background: active ? "#202024" : "transparent",
              borderLeft: active ? `3px solid ${T.yellow}` : "3px solid transparent",
              color: active ? T.ink : T.inkSoft, fontWeight: active ? 600 : 500, fontSize: 14,
            }}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none"
                stroke={active ? T.yellow : T.inkSoft} strokeWidth={active ? 2.1 : 1.8}
                strokeLinecap="round" strokeLinejoin="round">
                <path d={ICON[n.id]} />
              </svg>
              <span style={{ flex: 1 }}>{n.label}</span>
              {n.id === "alerts" && activeAlerts > 0 && (
                <span style={{
                  background: T.red, color: "#fff", fontSize: 11, fontWeight: 700,
                  minWidth: 20, height: 20, borderRadius: 10, display: "flex",
                  alignItems: "center", justifyContent: "center", padding: "0 6px",
                }}>{activeAlerts}</span>
              )}
            </Link>
          );
        })}
      </nav>

      <div style={{ background: "#202024", borderRadius: 16, padding: "16px 18px", border: `1px solid ${T.line}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 11, background: T.yellow,
            display: "flex", alignItems: "center", justifyContent: "center",
            fontWeight: 800, color: T.bg, fontSize: 14,
          }}>JN</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 13, color: T.ink }}>J. Nanoy</div>
            <div style={{ fontSize: 11, color: T.yellow }}>Super Admin</div>
          </div>
        </div>
      </div>
    </div>
  );
}
