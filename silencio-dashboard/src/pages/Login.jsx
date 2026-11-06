import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, session } from "../lib/api";
import libraryBg from "../assets/library.jpg";
import tipLogo from "../assets/tip-logo.jpg";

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
  const [loading, setLoading] = useState(false);

  const handleSignIn = async () => {
    if (!email || !password) {
      setError("Please enter both your email and password.");
      return;
    }
    setError(""); setLoading(true);
    try {
      const { user, token } = await api.login({ email, password });
      session.save(user, token);
      navigate("/overview");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const onKeyDown = (e) => { if (e.key === "Enter" && !loading) handleSignIn(); };

  return (
    <>
      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: none; }
        }
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(-6px); }
          to   { opacity: 1; transform: none; }
        }
        @keyframes scroll {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
        @keyframes pulse {
          0%, 100% { opacity: .45; transform: scale(1); }
          50%      { opacity: .9;  transform: scale(1.2); }
        }
        @keyframes eq {
          0%, 100% { transform: scaleY(0.4); }
          50%      { transform: scaleY(1);   }
        }
        @keyframes kenBurns {
        0%, 100% { transform: scale(1.06); }
        50%      { transform: scale(1.12); }
      }

        .silencio-page  { /* animation: fadeUp .6s ease both; */ }
        .silencio-stagger > * { animation: fadeUp .55s ease both; }
        .silencio-stagger > *:nth-child(1) { animation-delay: .05s; }
        .silencio-stagger > *:nth-child(2) { animation-delay: .15s; }
        .silencio-stagger > *:nth-child(3) { animation-delay: .25s; }

        .silencio-input { transition: border-color .18s ease, box-shadow .18s ease, background .18s ease; }
        .silencio-input:focus {
          border-color: ${C.yellow};
          box-shadow: 0 0 0 3px rgba(255, 212, 0, .15);
          background: #17171B;
          outline: none;
        }
        .silencio-primary {
          transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease;
        }
        .silencio-primary:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }
        .silencio-primary:active:not(:disabled) { transform: translateY(0); }
        .silencio-link { transition: color .15s ease; }
        .silencio-link:hover { color: #FFE34D; }
        .silencio-error { animation: slideIn .22s ease both; }
        .silencio-logo {
          transition: transform .25s ease, box-shadow .25s ease;
        }
        .silencio-logo:hover {
          transform: rotate(-3deg) scale(1.04);
          box-shadow: 0 8px 24px rgba(255, 212, 0, .35);
        }

        .silencio-dot { animation: pulse 1.8s ease-in-out infinite; }

        .silencio-wave-wrap {
          position: absolute; left: 0; right: 0;
          pointer-events: none; overflow: hidden;
        }
        .silencio-wave-track {
          width: 200%;
          height: 100%;
          animation: scroll 16s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 0.7))
                  drop-shadow(0 0 14px rgba(255, 212, 0, 0.4));
        }
        .silencio-wave-track.slow {
          animation-duration: 28s;
          filter: drop-shadow(0 0 5px rgba(255, 212, 0, 0.8))
                  drop-shadow(0 0 12px rgba(255, 212, 0, 0.4));
        }
        .silencio-content { position: relative; z-index: 1; }

        .silencio-eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; }
        .silencio-eq span {
          display: inline-block; width: 2px; height: 100%;
          background: currentColor; border-radius: 1px;
          transform-origin: bottom; animation: eq 1.2s ease-in-out infinite;
        }
        .silencio-eq span:nth-child(2) { animation-delay: .15s; }
        .silencio-eq span:nth-child(3) { animation-delay: .30s; }
        .silencio-eq span:nth-child(4) { animation-delay: .45s; }

        /* Library photo backdrop on the form side */
        .silencio-photo-bg {
          position: absolute; inset: 0;
          background-image: url(${libraryBg});
          background-size: cover;
          background-position: center;
          opacity: 1.5;
          animation: kenBurns 30s ease-in-out infinite alternate;
        }
        .silencio-photo-tint {
          position: absolute; inset: 0;
          background:
            linear-gradient(90deg, rgba(11,11,13,.35) 0%, rgba(11,11,13,.45) 50%, rgba(11,11,13,.55) 100%),
            linear-gradient(180deg, rgba(11,11,13,.2) 0%, rgba(11,11,13,.4) 50%, rgba(11,11,13,.7) 100%);
          pointer-events: none;
        }
      `}</style>

      <div className="silencio-page" style={{ display: "flex", minHeight: "100vh", background: C.bg, color: C.ink,
        fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>

        {/* LEFT BRAND PANEL */}
        <div style={{ position: "relative", overflow: "hidden", flex: 1, background: C.bg2, borderRight: `1px solid ${C.line}`,
          padding: "64px 72px", display: "flex", flexDirection: "column" }}>

          <div className="silencio-wave-wrap" style={{ bottom: 0, height: 70, opacity: .50 }}>
            <svg className="silencio-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
              <Wave color={C.yellow} thickness={1.5} />
            </svg>
          </div>
          <div className="silencio-wave-wrap" style={{ top: 220, height: 50, opacity: .50 }}>
            <svg className="silencio-wave-track slow" viewBox="0 0 1200 60" preserveAspectRatio="none">
              <Wave color={C.yellow} thickness={1} />
            </svg>
          </div>

          <div className="silencio-content" style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div className="silencio-logo" style={{ width: 72, height: 72, borderRadius: 14, overflow: "hidden",
  display: "flex", alignItems: "center", justifyContent: "center", cursor: "default",
  background: "transparent" }}>
  <img src={tipLogo} alt="T.I.P. logo"
    style={{ width: "100%", height: "100%", objectFit: "contain" }} />
</div>
              <div>
                <div style={{ fontSize: 26, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Silencio</div>
                <div style={{ fontSize: 13, color: C.inkFaint, display: "flex", alignItems: "center", gap: 6 }}>
                  <span className="silencio-dot" style={{ width: 6, height: 6, borderRadius: "50%", background: C.green, display: "inline-block" }} />
                  T.I.P. QC Library
                </div>
              </div>
            </div>

            <div style={{ marginTop: "auto", marginBottom: "auto" }}>
              <h1 style={{ fontSize: 40, fontWeight: 700, lineHeight: 1.15, fontFamily: "Space Grotesk, sans-serif" }}>
                Quiet, measured,<br /><span style={{ color: C.yellow }}>always watching.</span>
              </h1>
              <p style={{ fontSize: 15, color: C.inkSoft, marginTop: 18, maxWidth: 420, lineHeight: 1.6 }}>
                Real-time acoustic monitoring for the library — detect, locate, and resolve noise the moment it happens.
              </p>
              <div className="silencio-stagger" style={{ marginTop: 30, display: "flex", flexDirection: "column", gap: 16 }}>
                {["Live color-coded floor map", "Instant location-based alerts", "Evidence-based analytics"].map((f) => (
                  <div key={f} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span style={{ width: 22, height: 22, borderRadius: "50%", border: `1.5px solid ${C.green}`,
                      display: "flex", alignItems: "center", justifyContent: "center", color: C.green, fontSize: 12 }}>✓</span>
                    <span style={{ fontSize: 14 }}>{f}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="silencio-stagger" style={{ display: "flex", gap: 10 }}>
              {[["8 Quiet", C.green], ["2 Moderate", C.amber], ["1 Violation", C.red]].map(([t, col]) => (
                <span key={t} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 14px",
                  borderRadius: 17, background: "#1a1a1f", border: `1px solid ${C.line2}`, fontSize: 12, color: C.inkSoft }}>
                  <span className="silencio-eq" style={{ color: col }}>
                    <span /><span /><span /><span />
                  </span>
                  {t}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT FORM PANEL — with library photo behind */}
        <div style={{ position: "relative", overflow: "hidden", flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 40 }}>

          <div className="silencio-photo-bg" />
          <div className="silencio-photo-tint" />

          <div className="silencio-content" style={{ width: 380 }}>
            <h2 style={{ fontSize: 30, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Welcome back</h2>
            <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 6 }}>Sign in to your librarian dashboard</p>

            <label style={labelStyle}>EMAIL ADDRESS</label>
            <input className="silencio-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              onKeyDown={onKeyDown} placeholder="librarian@tip.edu.ph" style={inputStyle} />

            <label style={labelStyle}>PASSWORD</label>
            <div style={{ position: "relative" }}>
              <input className="silencio-input" type={showPw ? "text" : "password"} value={password}
                onChange={(e) => setPassword(e.target.value)} onKeyDown={onKeyDown}
                placeholder="••••••••" style={inputStyle} />
              <button className="silencio-link" onClick={() => setShowPw(!showPw)} style={{
                position: "absolute", right: 14, top: 26, background: "none", border: "none",
                color: C.inkFaint, cursor: "pointer", fontSize: 12 }}>
                {showPw ? "Hide" : "Show"}
              </button>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: C.inkSoft, cursor: "pointer" }}>
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)}
                  style={{ accentColor: C.yellow, width: 16, height: 16 }} />
                Remember me
              </label>
              <span className="silencio-link" onClick={() => navigate("/forgot-password")}
                style={{ fontSize: 13, color: C.yellow, cursor: "pointer" }}>Forgot password?</span>
            </div>

            {error && <div className="silencio-error" style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

            <button className="silencio-primary" onClick={handleSignIn} disabled={loading} style={{
              width: "100%", marginTop: 20, padding: 15, borderRadius: 13, border: "none",
              background: C.yellow, color: C.bg, fontWeight: 700, fontSize: 15,
              cursor: loading ? "wait" : "pointer", opacity: loading ? 0.7 : 1 }}>
              {loading ? "Signing in…" : "Sign in  →"}
            </button>

            <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 24 }}>
              New here?{" "}
              <span className="silencio-link" onClick={() => navigate("/create-account")}
                style={{ color: C.yellow, fontWeight: 600, cursor: "pointer" }}>Create an account</span>
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

function Wave({ color, thickness }) {
  return (
    <path
      d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
      fill="none" stroke={color} strokeWidth={thickness} strokeLinecap="round"
    />
  );
}

const labelStyle = {
  display: "block", fontSize: 12, color: "#A1A1AA", fontWeight: 600,
  letterSpacing: "0.4px", marginTop: 22, marginBottom: 8, fontFamily: "Space Grotesk, sans-serif",
};
const inputStyle = {
  width: "100%", padding: "15px 16px", borderRadius: 13, background: "#141417",
  border: `1.3px solid #323239`, color: "#F4F4F5", fontSize: 15, outline: "none", fontFamily: "inherit",
};