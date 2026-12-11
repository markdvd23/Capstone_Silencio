import { useEffect, useState } from "react";
import DashboardLayout, { Card, SectionTitle, TopBar } from "../components/DashboardLayout";
import { T } from "../theme/tokens";
import { api, session } from "../lib/api";

export default function Profile() {
  const [user, setUser] = useState(session.user());
  const [fullName, setFullName] = useState(user?.full_name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [saving, setSaving] = useState(false);

  const [activity, setActivity] = useState(null);
  const [mfaSetup, setMfaSetup] = useState(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaPassword, setMfaPassword] = useState("");
  const [mfaMode, setMfaMode] = useState(null);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaMsg, setMfaMsg] = useState("");
  const [mfaOk, setMfaOk] = useState(false);

  const refreshUser = async () => {
    const { user: latest } = await api.getMe();
    setUser(latest);
    setFullName(latest.full_name);
    setEmail(latest.email);
    session.save(latest, session.token());
    return latest;
  };

  useEffect(() => {
    // Fetch on mount: state is only set once the request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshUser().catch(() => {});          // keep the session user if this fails
    api.myActivity().then(setActivity).catch(() => setActivity(null));
  }, []);

  const handleStartMfa = async () => {
    setMfaBusy(true); setMfaMsg("");
    try {
      const r = await api.setupMfa();
      // Field names match the endpoint exactly: it returns qrCodeDataUrl and
      // otpauth. The secret is not sent separately — it is inside the otpauth
      // URL, which is what the QR encodes.
      setMfaSetup({ qr: r.qrCodeDataUrl, otpauth: r.otpauth });
    } catch (e) {
      setMfaOk(false); setMfaMsg(e.message);
    } finally {
      setMfaBusy(false);
    }
  };

  const handleEnableMfa = async () => {
    setMfaBusy(true); setMfaMsg("");
    try {
      await api.enableMfa(mfaCode);
      await refreshUser();
      setMfaSetup(null); setMfaCode("");
      setMfaOk(true); setMfaMsg("Two-factor authentication is on. You will be asked for a code next time you sign in.");
    } catch (e) {
      setMfaOk(false); setMfaMsg(e.message);
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async () => {
    setMfaBusy(true); setMfaMsg("");
    try {
      await api.disableMfa(mfaPassword);
      await refreshUser();
      setMfaMode(null); setMfaPassword("");
      setMfaOk(true); setMfaMsg("Two-factor authentication is off.");
    } catch (e) {
      setMfaOk(false); setMfaMsg(e.message);
    } finally {
      setMfaBusy(false);
    }
  };

  const handleSave = async () => {
    if (!fullName.trim()) {
      setMsg({ type: "err", text: "Name cannot be empty." }); return;
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
    if (!normalizedEmail || !emailValid) {
      setMsg({ type: "err", text: "Enter a valid email address." }); return;
    }
    if (password && password !== confirm) {
      setMsg({ type: "err", text: "Passwords do not match." }); return;
    }
    // The server refuses a password or email change without the current
    // password, so ask for it here instead of round-tripping to an error.
    const sensitive = Boolean(password) || normalizedEmail !== (user?.email || "").toLowerCase();
    if (sensitive && !currentPassword) {
      setMsg({ type: "err", text: "Enter your current password to change your password or email." }); return;
    }
    setMsg({ type: "", text: "" }); setSaving(true);
    try {
      const body = { full_name: fullName, email: normalizedEmail };
      if (password) body.password = password;
      if (sensitive) body.current_password = currentPassword;
      const { user: updated, token } = await api.updateMe(body);
      // Refresh the stored session and local profile state.
      session.save(updated, token || session.token());
      window.dispatchEvent(new CustomEvent("silencio:user-updated", { detail: { user: updated } }));
      setUser(updated);
      setEmail(updated.email);
      setFullName(updated.full_name);
      setMsg({ type: "ok", text: "Profile updated successfully." });
      setPassword(""); setConfirm(""); setCurrentPassword("");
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
          <input value={email} onChange={(e) => setEmail(e.target.value)} style={inp} />
          <p style={{ fontSize: 11, color: T.inkFaint, marginTop: 5 }}>Update your email address to keep your login current.</p>

          <label style={lbl}>NEW PASSWORD (leave blank to keep current)</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••" style={inp} />

          <label style={lbl}>CONFIRM NEW PASSWORD</label>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            placeholder="••••••••" style={inp} autoComplete="new-password" />

          <label style={lbl}>CURRENT PASSWORD (needed to change password or email)</label>
          <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="••••••••" style={inp} autoComplete="current-password" />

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

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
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

            <Fact label="Assigned building" value={user?.building_name || user?.building_id || "All buildings"} />
            <Fact label="Account created" value={user?.created_at
              ? new Date(user.created_at).toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" })
              : "—"} />
            <Fact label="Status" value={user?.is_active === false ? "Disabled" : "Active"}
              color={user?.is_active === false ? T.red : T.green} />

            <div style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.6, marginTop: 16,
                          paddingTop: 14, borderTop: `1px solid ${T.line}` }}>
              {user?.role === "Library Admin"
                ? "As Library Admin, you can configure thresholds, manage staff accounts, monitor devices, and view analytics."
                : "As Staff, you can monitor the floor map and respond to alerts. Configuration is reserved for Library Admin."}
            </div>
          </Card>

          {/* Two-factor authentication was fully implemented — setup, QR code,
              verification at login — but nothing in the interface offered it, so
              no account had ever enabled it. A built feature nobody can reach is
              the same as a missing one. */}
          <Card>
            <SectionTitle>Two-factor authentication</SectionTitle>
            {user?.mfa_enabled ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                  <span style={{ width: 9, height: 9, borderRadius: "50%", background: T.green }} />
                  <span style={{ fontSize: 14, fontWeight: 700, color: T.green }}>On</span>
                </div>
                <p style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.55, margin: "0 0 14px" }}>
                  Signing in asks for a code from your authenticator app as well as your password.
                </p>
                {mfaMode === "disable" ? (
                  <>
                    <label style={lbl}>CONFIRM YOUR PASSWORD</label>
                    <input type="password" value={mfaPassword} placeholder="••••••••"
                      onChange={(e) => setMfaPassword(e.target.value)} style={inp} />
                    <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                      <button onClick={handleDisableMfa} disabled={mfaBusy} style={dangerBtn}>
                        {mfaBusy ? "Turning off…" : "Turn off"}
                      </button>
                      <button onClick={() => { setMfaMode(null); setMfaPassword(""); setMfaMsg(""); }} style={plainBtn}>
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <button onClick={() => { setMfaMode("disable"); setMfaMsg(""); }} style={plainBtn}>
                    Turn off
                  </button>
                )}
              </>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                  <span style={{ width: 9, height: 9, borderRadius: "50%", background: T.inkFaint }} />
                  <span style={{ fontSize: 14, fontWeight: 700, color: T.inkSoft }}>Off</span>
                </div>
                <p style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.55, margin: "0 0 14px" }}>
                  Add a second step at sign-in using an authenticator app, so a stolen
                  password is not enough on its own.
                </p>
                {mfaSetup ? (
                  <>
                    {mfaSetup.qr && (
                      <img src={mfaSetup.qr} alt="Two-factor QR code" style={{
                        width: 168, height: 168, borderRadius: 10, background: "#fff",
                        padding: 8, display: "block", marginBottom: 12,
                      }} />
                    )}
                    <p style={{ fontSize: 12, color: T.inkFaint, lineHeight: 1.5, margin: "0 0 10px" }}>
                      Scan this with Google Authenticator or similar, then enter the 6-digit
                      code it shows.
                    </p>
                    <label style={lbl}>CODE FROM YOUR APP</label>
                    <input value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="123456" inputMode="numeric" style={inp} />
                    <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                      <button onClick={handleEnableMfa} disabled={mfaBusy || mfaCode.length !== 6} style={{
                        ...plainBtn, background: T.yellow, color: T.bg, border: "none",
                        opacity: mfaBusy || mfaCode.length !== 6 ? 0.5 : 1,
                      }}>
                        {mfaBusy ? "Verifying…" : "Verify and turn on"}
                      </button>
                      <button onClick={() => { setMfaSetup(null); setMfaCode(""); setMfaMsg(""); }} style={plainBtn}>
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <button onClick={handleStartMfa} disabled={mfaBusy} style={{
                    ...plainBtn, background: T.yellow, color: T.bg, border: "none",
                  }}>
                    {mfaBusy ? "Preparing…" : "Set up two-factor"}
                  </button>
                )}
              </>
            )}
            {mfaMsg && (
              <div style={{
                marginTop: 12, padding: "10px 14px", borderRadius: 10, fontSize: 13,
                background: mfaOk ? "rgba(61,220,132,.08)" : "rgba(255,77,79,.08)",
                border: `1px solid ${mfaOk ? "rgba(61,220,132,.3)" : "rgba(255,77,79,.3)"}`,
                color: mfaOk ? T.green : T.red,
              }}>{mfaMsg}</div>
            )}
          </Card>

          <Card>
            <SectionTitle>Recent sign-ins</SectionTitle>
            {activity?.failedLast30Days > 0 && (
              <div style={{
                background: "rgba(255,176,32,.08)", border: "1px solid rgba(255,176,32,.3)",
                borderRadius: 10, padding: "10px 14px", fontSize: 13, color: T.amber, marginBottom: 14,
              }}>
                {activity.failedLast30Days} failed sign-in attempt{activity.failedLast30Days > 1 ? "s" : ""} on
                your account in the last 30 days. If none were you, change your password.
              </div>
            )}
            {!activity ? (
              <p style={{ fontSize: 13, color: T.inkFaint }}>Loading…</p>
            ) : activity.logins.length === 0 ? (
              <p style={{ fontSize: 13, color: T.inkFaint }}>No sign-ins recorded yet.</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                {activity.logins.map((l, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
                    <span style={{
                      width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
                      background: l.success ? T.green : T.red,
                    }} />
                    <span style={{ color: T.ink, flex: 1 }}>
                      {new Date(l.created_at).toLocaleString("en-PH", {
                        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
                      })}
                    </span>
                    <span style={{ color: T.inkFaint }}>{l.ip_address || "—"}</span>
                    <span style={{ color: l.success ? T.inkFaint : T.red, minWidth: 46, textAlign: "right" }}>
                      {l.success ? "ok" : "failed"}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {activity && (
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${T.line}`,
                            display: "flex", gap: 26 }}>
                <div>
                  <div style={{ fontSize: 22, fontWeight: 700, color: T.ink, fontFamily: "Space Grotesk" }}>
                    {activity.alertsHandled}
                  </div>
                  <div style={{ fontSize: 12, color: T.inkFaint }}>alerts you handled</div>
                </div>
                <div>
                  <div style={{ fontSize: 22, fontWeight: 700, color: T.ink, fontFamily: "Space Grotesk" }}>
                    {activity.incidentsLogged}
                  </div>
                  <div style={{ fontSize: 12, color: T.inkFaint }}>incidents you logged</div>
                </div>
              </div>
            )}
          </Card>
        </div>

      </div>
    </DashboardLayout>
  );
}

function Fact({ label, value, color }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline",
                  gap: 12, padding: "7px 0", fontSize: 13 }}>
      <span style={{ color: T.inkSoft }}>{label}</span>
      <span style={{ color: color || T.ink, fontWeight: 600, textAlign: "right" }}>{value}</span>
    </div>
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
const plainBtn = {
  padding: "10px 16px", borderRadius: 11, background: "transparent",
  color: "#A1A1AA", border: "1px solid #323239", fontSize: 13, fontWeight: 700,
  cursor: "pointer", fontFamily: "inherit",
};
const dangerBtn = {
  ...plainBtn, color: "#FF4D4F", borderColor: "rgba(255,77,79,.4)",
  background: "rgba(255,77,79,.10)",
};