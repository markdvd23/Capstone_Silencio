import { useState } from "react";
import { useNavigate } from "react-router-dom";

// Theme colors (kept local so this file is self-contained)
const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");

  const handleSignIn = () => {
    // Simple front-end check. Real authentication happens on your backend later.
    if (!email || !password) {
      setError("Please enter both your email and password.");
      return;
    }
    setError("");
    navigate("/overview");
  };

  // Let Enter key submit
  const onKeyDown = (e) => { if (e.key === "Enter") handleSignIn(); };

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: C.bg, color: C.ink,
      fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>

      {/* LEFT BRAND PANEL */}
      <div style={{ flex: 1, background: C.bg2, borderRight: `1px solid ${C.line}`,
        padding: "64px 72px", display: "flex", flexDirection: "column", position: "relative" }}>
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
          <div style={{ marginTop: 30, display: "flex", flexDirection: "column", gap: 16 }}>
            {["Live color-coded floor map", "Instant location-based alerts", "Evidence-based analytics"].map((f) => (
              <div key={f} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ width: 22, height: 22, borderRadius: "50%", border: `1.5px solid ${C.green}`,
                  display: "flex", alignItems: "center", justifyContent: "center", color: C.green, fontSize: 12 }}>✓</span>
                <span style={{ fontSize: 14 }}>{f}</span>
              </div>
            ))}
          </div>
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

      {/* RIGHT FORM PANEL */}
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 40 }}>
        <div style={{ width: 380 }}>
          <h2 style={{ fontSize: 30, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Welcome back</h2>
          <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 6 }}>Sign in to your librarian dashboard</p>

          {/* EMAIL */}
          <label style={labelStyle}>EMAIL ADDRESS</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="librarian@tip.edu.ph"
            style={inputStyle}
          />

          {/* PASSWORD */}
          <label style={labelStyle}>PASSWORD</label>
          <div style={{ position: "relative" }}>
            <input
              type={showPw ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="••••••••"
              style={inputStyle}
            />
            <button onClick={() => setShowPw(!showPw)} style={{
              position: "absolute", right: 14, top: 26, background: "none", border: "none",
              color: C.inkFaint, cursor: "pointer", fontSize: 12 }}>
              {showPw ? "Hide" : "Show"}
            </button>
          </div>

          {/* REMEMBER + FORGOT */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: C.inkSoft, cursor: "pointer" }}>
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)}
                style={{ accentColor: C.yellow, width: 16, height: 16 }} />
              Remember me
            </label>
            <span onClick={() => navigate("/forgot-password")}
              style={{ fontSize: 13, color: C.yellow, cursor: "pointer" }}>Forgot password?</span>
          </div>

          {error && <div style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

          {/* SIGN IN */}
          <button onClick={handleSignIn} style={{
            width: "100%", marginTop: 20, padding: 15, borderRadius: 13, border: "none",
            background: C.yellow, color: C.bg, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>
            Sign in  →
          </button>

          {/* CREATE ACCOUNT */}
          <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 24 }}>
            New here?{" "}
            <span onClick={() => navigate("/create-account")}
              style={{ color: C.yellow, fontWeight: 600, cursor: "pointer" }}>Create an account</span>
          </p>
        </div>
      </div>
    </div>
  );
}

const labelStyle = {
  display: "block", fontSize: 12, color: C.inkSoft, fontWeight: 600,
  letterSpacing: "0.4px", marginTop: 22, marginBottom: 8, fontFamily: "Space Grotesk, sans-serif",
};
const inputStyle = {
  width: "100%", padding: "15px 16px", borderRadius: 13, background: "#141417",
  border: `1.3px solid ${C.line2}`, color: C.ink, fontSize: 15, outline: "none",
  fontFamily: "inherit",
};
