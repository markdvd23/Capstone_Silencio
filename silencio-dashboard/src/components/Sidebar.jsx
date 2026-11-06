import { Link, useLocation, useNavigate } from "react-router-dom";
import { T } from "../theme/tokens";
import { session } from "../lib/api";
import tipLogo from "../assets/tip-logo.jpg";

// Grouped rather than flat.
//
// An admin sees eleven destinations. Presented as one undifferentiated list
// that reads as clutter, and the two that matter during an actual shift —
// what is happening now, and what needs handling — sit in the middle of it
// with Users and Settings for company.
//
// The groups answer three different questions, asked at three different times:
// what is happening right now, how have we been doing, and how is the system
// set up. A librarian on shift never needs the third; an admin needs it rarely.
const NAV_GROUPS = [
  {
    heading: null,          // the working set needs no label; it is the default
    items: [
      { to: "/monitor",   id: "monitor",   label: "Live Monitor", admin: false },
      { to: "/floor-map", id: "floor",     label: "Floor Map",    admin: false },
      { to: "/alerts",    id: "alerts",    label: "Alerts",       admin: false },
    ],
  },
  {
    heading: "Review",
    items: [
      { to: "/overview",  id: "overview",  label: "Overview",     admin: true },
      { to: "/analytics", id: "analytics", label: "Analytics",    admin: true },
      { to: "/reports",   id: "reports",   label: "Reports",      admin: true },
    ],
  },
  {
    heading: "Configure",
    items: [
      { to: "/devices",   id: "nodes",     label: "Devices",      admin: true },
      { to: "/locations", id: "locations", label: "Locations",    admin: true },
      { to: "/users",     id: "users",     label: "Users",        admin: true },
      { to: "/settings",  id: "settings",  label: "Settings",     admin: true },
    ],
  },
  {
    heading: null,
    items: [
      { to: "/profile",   id: "profile",   label: "Profile",      admin: false },
    ],
  },
];

const ICON = {
  monitor: "M3 12h4l3-8 4 16 3-8h4",
  overview: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
  floor: "M9 3L3 6v15l6-3 6 3 6-3V3l-6 3-6-3zm0 0v15m6-12v15",
  alerts: "M12 22a2 2 0 002-2h-4a2 2 0 002 2zm6-6V11a6 6 0 00-5-5.9V4a1 1 0 10-2 0v1.1A6 6 0 006 11v5l-2 2v1h16v-1l-2-2z",
  analytics: "M5 21V9m7 12V3m7 18v-7",
  reports: "M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5zm0 0v5h5M9 13h6M9 17h6",
  locations: "M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5M9 11h.01M15 11h.01",
  nodes: "M4 4h16v12H4V4zm6 16h4m-2-4v4",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.6-2-3.5-2.4 1a7.5 7.5 0 00-2-1.2L14.4 3h-4l-.5 2.5a7.5 7.5 0 00-2 1.2l-2.4-1-2 3.5 2 1.6a7.4 7.4 0 00 0 2.4l-2 1.6 2 3.5 2.4-1a7.5 7.5 0 002 1.2l.5 2.5h4l.5-2.5a7.5 7.5 0 002-1.2l2.4 1 2-3.5-2-1.6a7.4 7.4 0 00.1-1.2z",
  profile: "M12 12a4 4 0 100-8 4 4 0 000 8zm0 2c-4 0-7 2-7 5v1h14v-1c0-3-3-5-7-5z",
  users: "M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm14 10v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75",
};

function initialsOf(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function Sidebar({ activeAlerts = 0, repeatOffenders = 0 }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const user = session.user();

  const displayName = user?.full_name || "Guest";
  const displayRole = user?.role || "Staff";
  const initials = initialsOf(displayName);

  const handleLogout = () => {
    session.clear();
    navigate("/");
  };

  return (
    <div className="sidebar-shell" style={{ background: T.bg2, borderColor: T.line }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "0 4px 26px" }}>
        <div style={{
          width: 42, height: 42, borderRadius: 12, overflow: "hidden",
          display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
          background: "rgba(255,255,255,0.04)",
        }}>
          <img src={tipLogo} alt="T.I.P. logo"
            style={{ width: "100%", height: "100%", objectFit: "contain" }} />
        </div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 18, lineHeight: 1.1, fontFamily: "Space Grotesk, sans-serif" }}>Silencio</div>
          <div style={{ fontSize: 11, color: displayRole === "Library Admin" ? T.yellow : T.green, marginTop: 3, fontWeight: 600 }}>
            {displayRole === "Library Admin" ? "Admin Console" : "Staff Console"} · T.I.P. QC Library
          </div>
        </div>
      </div>

      <nav style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
  {NAV_GROUPS.map((group, groupIndex) => {
          const items = group.items.filter((n) => !n.admin || displayRole === "Library Admin");
          // A group whose every item is admin-only disappears for staff, and
          // must take its heading and spacing with it.
          if (items.length === 0) return null;
          return (
            <div key={group.heading || `group-${groupIndex}`}
              style={{ marginTop: groupIndex === 0 ? 0 : 18 }}>
              {group.heading && (
                <div style={{
                  fontSize: 10, letterSpacing: ".13em", textTransform: "uppercase",
                  color: T.inkFaint, fontWeight: 600, padding: "0 14px 8px",
                }}>{group.heading}</div>
              )}
              {items.map((n) => {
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
                <span style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
                  <span style={{
                    background: T.red, color: "#fff", fontSize: 11, fontWeight: 700,
                    minWidth: 20, height: 20, borderRadius: 10, display: "flex",
                    alignItems: "center", justifyContent: "center", padding: "0 6px",
                  }}>{activeAlerts}</span>
                  {repeatOffenders > 0 && (
                    <span style={{
                      position: "absolute", top: -6, right: -6, width: 18, height: 18,
                      borderRadius: 999, background: T.yellow, color: T.bg, fontSize: 9,
                      fontWeight: 700, display: "flex", alignItems: "center",
                      justifyContent: "center", border: `1px solid ${T.bg}`,
                    }}>{repeatOffenders}</span>
                  )}
                </span>
              )}
            </Link>
          );
              })}
            </div>
          );
        })}
      </nav>

      <div style={{ background: "#202024", borderRadius: 16, padding: "14px 16px", border: `1px solid ${T.line}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 11, background: T.yellow,
            display: "flex", alignItems: "center", justifyContent: "center",
            fontWeight: 800, color: T.bg, fontSize: 14, flexShrink: 0,
          }}>{initials}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 13, color: T.ink,
              whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{displayName}</div>
            <div style={{ fontSize: 11, color: T.yellow }}>{displayRole}</div>
          </div>
        </div>
        <button onClick={handleLogout} style={{
          width: "100%", marginTop: 10, padding: "8px 10px", borderRadius: 9,
          background: "transparent", color: T.inkSoft, border: `1px solid ${T.line2}`,
          fontSize: 12, fontWeight: 600, cursor: "pointer",
          transition: "background .15s ease, color .15s ease, border-color .15s ease",
        }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "#1a1a1f"; e.currentTarget.style.color = T.red; e.currentTarget.style.borderColor = T.red; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = T.inkSoft; e.currentTarget.style.borderColor = T.line2; }}>
          Sign out
        </button>
      </div>
    </div>
  );
}