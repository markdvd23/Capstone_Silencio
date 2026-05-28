import { useState } from "react";
import { useNavigate } from "react-router-dom";

const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function CreateAccount() {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("Library Admin");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");

  // Password strength: simple length + variety check (0-3)
  const strength = scorePassword(password);
  const strengthLabel = ["", "Weak", "Fair", "Strong"][strength];
  const strengthColor = ["", C.red, C.amber, C.green][strength];

  const handleCreate = () => {
    if (!fullName || !email || !password || !confirm) {
      setError("Please fill in all fields."); return;
    }
    if (password !== confirm) {
      setError("Passwords do not match."); return;
    }
    if (!agree) {
      setError("Please agree to the acceptable-use policy."); return;
    }
    setError("");
    // No backend yet — for now, send them to the login page to sign in.
    // Later, this will POST the new account to your server.
    navigate("/");
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: C.bg, color: C.ink,
      fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>

      {/* LEFT BRAND PANEL */}
      <BrandPanel C={C} />

      {/* RIGHT FORM */}
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 40 }}>
        <div style={{ width: 380 }}>
          <h2 style={{ fontSize: 30, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Create your account</h2>
          <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 6 }}>Request librarian access to Silencio</p>

          <label style={labelStyle}>FULL NAME</label>
          <input value={fullName} onChange={(e) => setFullName(e.target.value)}
            placeholder="Juan Dela Cruz" style={inputStyle} />

          <label style={labelStyle}>EMAIL ADDRESS</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="librarian@tip.edu.ph" style={inputStyle} />

          {/* ROLE SELECTOR */}
          <label style={labelStyle}>ROLE</label>
          <div style={{ display: "flex", background: "#141417", border: `1.3px solid ${C.line2}`,
            borderRadius: 13, padding: 4, gap: 4 }}>
            {["Library Admin", "Staff"].map((r) => (
              <button key={r} onClick={() => setRole(r)} style={{
                flex: 1, padding: 11, borderRadius: 10, border: "none", cursor: "pointer",
                fontSize: 13, fontWeight: role === r ? 700 : 500,
                background: role === r ? C.yellow : "transparent",
                color: role === r ? C.bg : C.inkSoft }}>{r}</button>
            ))}
          </div>

          <label style={labelStyle}>PASSWORD</label>
          <div style={{ position: "relative" }}>
            <input type={showPw ? "text" : "password"} value={password}
              onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" style={inputStyle} />
            <button onClick={() => setShowPw(!showPw)} style={eyeStyle(C)}>{showPw ? "Hide" : "Show"}</button>
          </div>

          <label style={labelStyle}>CONFIRM PASSWORD</label>
          <input type={showPw ? "text" : "password"} value={confirm}
            onChange={(e) => setConfirm(e.target.value)} placeholder="••••••••" style={inputStyle} />

          {/* STRENGTH BAR */}
          {password && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
              <div style={{ flex: 1, height: 5, background: "#232328", borderRadius: 5 }}>
                <div style={{ width: (strength / 3) * 100 + "%", height: "100%",
                  background: strengthColor, borderRadius: 5, transition: "width .2s" }} />
              </div>
              <span style={{ fontSize: 11, color: strengthColor, fontWeight: 600 }}>{strengthLabel}</span>
            </div>
          )}

          {/* TERMS */}
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13,
            color: C.inkSoft, marginTop: 16, cursor: "pointer" }}>
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)}
              style={{ accentColor: C.yellow, width: 16, height: 16 }} />
            I agree to the acceptable-use policy
          </label>

          {error && <div style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

          <button onClick={handleCreate} style={{
            width: "100%", marginTop: 20, padding: 15, borderRadius: 13, border: "none",
            background: C.yellow, color: C.bg, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>
            Create account  →
          </button>

          <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 24 }}>
            Already have an account?{" "}
            <span onClick={() => navigate("/")} style={{ color: C.yellow, fontWeight: 600, cursor: "pointer" }}>Sign in</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function scorePassword(pw) {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 8) s++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
  if (/[0-9]/.test(pw) || /[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(s, 3);
}

// Shared brand panel (same as login) — kept here so the file stands alone.
export function BrandPanel({ C }) {
  return (
    <div style={{ flex: 1, background: C.bg2, borderRight: `1px solid ${C.line}`,
      padding: "64px 72px", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ width: 52, height: 52, borderRadius: 13, background: C.yellow,
          display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span style={{ color: C.bg, fontWeight: 700, fontSize: 18, fontFamily: "Space Grotesk, sans-serif" }}>T·I·P</span>
        </div>
        <div>
          <div style={{ fontSize: 26, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Silencio</div>
          <div style={{ fontSize: 13, color: C.inkFaint }}>T.I.P. QC Library</div>
        </div>
      </div>
      <div style={{ marginTop: "auto", marginBottom: "auto" }}>
        <h1 style={{ fontSize: 40, fontWeight: 700, lineHeight: 1.15, fontFamily: "Space Grotesk, sans-serif" }}>
          Quiet, measured,<br /><span style={{ color: C.yellow }}>always watching.</span>
        </h1>
        <p style={{ fontSize: 15, color: C.inkSoft, marginTop: 18, maxWidth: 420, lineHeight: 1.6 }}>
          Real-time acoustic monitoring for the library — detect, locate, and resolve noise the moment it happens.
        </p>
      </div>
      <div style={{ display: "flex", gap: 10 }}>
        {[["8 Quiet", C.green], ["2 Moderate", C.amber], ["1 Violation", C.red]].map(([t, col]) => (
          <span key={t} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px",
            borderRadius: 17, background: "#1a1a1f", border: `1px solid ${C.line2}`, fontSize: 12, color: C.inkSoft }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: col }} />{t}
          </span>
        ))}
      </div>
    </div>
  );
}

const labelStyle = {
  display: "block", fontSize: 12, color: C.inkSoft, fontWeight: 600,
  letterSpacing: "0.4px", marginTop: 20, marginBottom: 8, fontFamily: "Space Grotesk, sans-serif",
};
const inputStyle = {
  width: "100%", padding: "15px 16px", borderRadius: 13, background: "#141417",
  border: `1.3px solid ${C.line2}`, color: C.ink, fontSize: 15, outline: "none", fontFamily: "inherit",
};
const eyeStyle = (C) => ({
  position: "absolute", right: 14, top: 26, background: "none", border: "none",
  color: C.inkFaint, cursor: "pointer", fontSize: 12,
});
