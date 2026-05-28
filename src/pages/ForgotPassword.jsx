import { useState } from "react";
import { useNavigate } from "react-router-dom";

const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const handleSend = () => {
    if (!email) { setError("Please enter your email address."); return; }
    setError("");
    // No backend yet — show a success state. Later this POSTs to your server
    // which emails a real reset link.
    setSent(true);
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: C.bg, color: C.ink,
      fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>

      {/* LEFT BRAND PANEL */}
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
      </div>

      {/* RIGHT FORM */}
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 40 }}>
        <div style={{ width: 380 }}>
          {/* lock icon */}
          <div style={{ width: 56, height: 56, borderRadius: 15, background: "#2a2510",
            display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 24 }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={C.yellow}
              strokeWidth="2" strokeLinecap="round">
              <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" />
            </svg>
          </div>

          {!sent ? (
            <>
              <h2 style={{ fontSize: 28, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Reset your password</h2>
              <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 8, lineHeight: 1.5 }}>
                Enter the email linked to your account and we'll send a secure reset link.
              </p>

              <label style={labelStyle}>EMAIL ADDRESS</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSend()}
                placeholder="librarian@tip.edu.ph" style={inputStyle} />

              {error && <div style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

              <button onClick={handleSend} style={{
                width: "100%", marginTop: 20, padding: 15, borderRadius: 13, border: "none",
                background: C.yellow, color: C.bg, fontWeight: 700, fontSize: 15, cursor: "pointer" }}>
                Send reset link  →
              </button>
            </>
          ) : (
            <>
              <h2 style={{ fontSize: 28, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Check your email</h2>
              <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 8, lineHeight: 1.5 }}>
                If an account exists for <b style={{ color: C.ink }}>{email}</b>, a reset link is on its way.
              </p>
            </>
          )}

          <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 28 }}>
            <span onClick={() => navigate("/")} style={{ color: C.inkSoft, cursor: "pointer" }}>← Back to sign in</span>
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
  border: `1.3px solid ${C.line2}`, color: C.ink, fontSize: 15, outline: "none", fontFamily: "inherit",
};
