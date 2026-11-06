import { useState } from "react";
import DashboardLayout, { Card, SectionTitle, TopBar } from "../components/DashboardLayout";
import { T } from "../theme/tokens";
import { api, session } from "../lib/api";

export default function Profile() {
  const user = session.user();
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!fullName.trim()) {
      setMsg({ type: "err", text: "Name cannot be empty." }); return;
    }
    if (password && password !== confirm) {
      setMsg({ type: "err", text: "Passwords do not match." }); return;
    }
    setMsg({ type: "", text: "" }); setSaving(true);
    try {
      const body = { full_name: fullName };
      if (password) body.password = password;
      const { user: updated } = await api.updateMe(body);
      // Refresh the stored session so the sidebar updates
      session.save(updated, session.token());
      setMsg({ type: "ok", text: "Profile updated. Sidebar will refresh on next page change." });
      setPassword(""); setConfirm("");
    } catch (e) {
      setMsg({ type: "err", text: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <TopBar title="Profile" subtitle="Your account details and credentials" />

      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr", gap: 16 }}>
        <Card>
          <SectionTitle>Account information</SectionTitle>

          <label style={lbl}>FULL NAME</label>
          <input value={fullName} onChange={(e) => setFullName(e.target.value)} style={inp} />

          <label style={lbl}>EMAIL ADDRESS</label>
          <input value={user?.email || ""} disabled
            style={{ ...inp, opacity: 0.6, cursor: "not-allowed" }} />
          <p style={{ fontSize: 11, color: T.inkFaint, marginTop: 5 }}>Email cannot be changed.</p>

          <label style={lbl}>NEW PASSWORD (leave blank to keep current)</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••" style={inp} />

          <label style={lbl}>CONFIRM NEW PASSWORD</label>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••" style={inp} />

          {msg.text && (
            <div style={{
              marginTop: 14, padding: "10px 14px", borderRadius: 10, fontSize: 13,
              background: msg.type === "ok" ? "rgba(61,220,132,.08)" : "rgba(255,77,79,.08)",
              border: `1px solid ${msg.type === "ok" ? "rgba(61,220,132,.3)" : "rgba(255,77,79,.3)"}`,
              color: msg.type === "ok" ? T.green : T.red,
            }}>{msg.text}</div>
          )}

          <button onClick={handleSave} disabled={saving} style={{
            marginTop: 20, padding: "12px 20px", borderRadius: 12, border: "none",
            background: T.yellow, color: T.bg, fontWeight: 700, fontSize: 13,
            cursor: saving ? "wait" : "pointer", opacity: saving ? 0.7 : 1,
          }}>{saving ? "Saving…" : "Save changes"}</button>
        </Card>

        <Card>
          <SectionTitle>Your role</SectionTitle>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 18 }}>
            <div style={{
              width: 48, height: 48, borderRadius: 12, background: T.yellow,
              color: T.bg, fontWeight: 800, fontSize: 16, display: "flex",
              alignItems: "center", justifyContent: "center",
            }}>{initials(user?.full_name)}</div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{user?.full_name}</div>
              <div style={{ fontSize: 13, color: T.yellow }}>{user?.role}</div>
            </div>
          </div>
          <div style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.6 }}>
            {user?.role === "Library Admin"
              ? "As Library Admin, you can configure thresholds, manage staff accounts, monitor devices, and view analytics."
              : "As Staff, you can monitor the floor map and respond to alerts. Configuration is reserved for Library Admin."}
          </div>
        </Card>
      </div>
    </DashboardLayout>
  );
}

function initials(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts.at(-1)[0]).toUpperCase();
}

const lbl = {
  display: "block", fontSize: 12, color: "#A1A1AA", fontWeight: 600,
  letterSpacing: "0.4px", marginTop: 18, marginBottom: 8, fontFamily: "Space Grotesk, sans-serif",
};
const inp = {
  width: "100%", padding: "13px 16px", borderRadius: 12, background: "#141417",
  border: `1.3px solid #323239`, color: "#F4F4F5", fontSize: 14, outline: "none",
  fontFamily: "inherit",
};