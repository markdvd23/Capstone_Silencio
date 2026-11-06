import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-forgot.jpg";
import tipLogo from "../assets/tip-logo.jpg";

const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [fallbackUrl, setFallbackUrl] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSend = async () => {
    if (!email) { setError("Please enter your email address."); return; }
    setError(""); setFallbackUrl(null); setLoading(true);
    try {
      const result = await api.requestPasswordReset(email.trim().toLowerCase());
      if (result?.fallback && result.resetUrl) {
        setFallbackUrl(result.resetUrl);
      }
      setSent(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{`
        @keyframes fadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        @keyframes slideIn { from { opacity: 0; transform: translateX(-6px); } to { opacity: 1; transform: none; } }
        @keyframes fadeInScale { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: none; } }
        @keyframes scroll { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes pulse { 0%,100% { opacity: .45; transform: scale(1); } 50% { opacity: .9; transform: scale(1.2); } }
        @keyframes eq { 0%,100% { transform: scaleY(0.4); } 50% { transform: scaleY(1); } }
        @keyframes kenBurns {
          0%, 100% { transform: scale(1.06); }
          50%      { transform: scale(1.12); }
        }
        @keyframes lockGlow {
          0%, 100% { box-shadow: 0 0 0 rgba(255, 212, 0, 0); }
          50%      { box-shadow: 0 0 24px rgba(255, 212, 0, 0.35); }
        }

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
        .silencio-primary { transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease; }
        .silencio-primary:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }
        .silencio-primary:active:not(:disabled) { transform: translateY(0); }
        .silencio-link { transition: color .15s ease; }
        .silencio-link:hover { color: #FFE34D; }
        .silencio-error { animation: slideIn .22s ease both; }
        .silencio-success { animation: fadeInScale .35s ease both; }
        .silencio-logo { transition: transform .25s ease, box-shadow .25s ease; }
        .silencio-logo:hover {
          transform: rotate(-3deg) scale(1.04);
          box-shadow: 0 8px 24px rgba(255, 212, 0, .35);
        }

        .silencio-dot { animation: pulse 1.8s ease-in-out infinite; }
        .silencio-lock { animation: lockGlow 2.6s ease-in-out infinite; }

        .silencio-wave-wrap {
          position: absolute; left: 0; right: 0;
          pointer-events: none; overflow: hidden;
        }
        .silencio-wave-track {
          width: 200%; height: 100%;
          animation: scroll 16s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 0.7))
                  drop-shadow(0 0 14px rgba(255, 212, 0, 0.4));
        }
        .silencio-wave-track.slow {
          animation-duration: 28s;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.7))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.35));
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

        .silencio-photo-bg {
          position: absolute;
          top: 0; left: 0; right: 0; bottom: 0;
          background-image: url(${libraryBg});
          background-size: cover;
          background-position: center;
          opacity: 0.50;
          animation: kenBurns 30s ease-in-out infinite;
          will-change: transform;
          backface-visibility: hidden;
          transform: translateZ(0);
        }
        .silencio-photo-tint {
          position: absolute; inset: 0;
          background:
            linear-gradient(90deg, rgba(11,11,13,.55) 0%, rgba(11,11,13,.15) 50%, rgba(11,11,13,.55) 100%),
            linear-gradient(180deg, rgba(11,11,13,.2) 0%, rgba(11,11,13,.1) 50%, rgba(11,11,13,.35) 100%);
          pointer-events: none;
        }
      `}</style>

      <div className="auth-page silencio-page" style={{ background: C.bg, color: C.ink,
        fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>

        {/* LEFT BRAND PANEL */}
        <div className="auth-panel auth-panel--brand" style={{ background: C.bg2, borderRight: `1px solid ${C.line}` }}>

          <div className="silencio-wave-wrap" style={{ bottom: 0, height: 70, opacity: .35 }}>
            <svg className="silencio-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
              <Wave color={C.yellow} thickness={1.5} />
            </svg>
          </div>
          <div className="silencio-wave-wrap" style={{ top: 220, height: 50, opacity: .45 }}>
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
              {[["8 Quiet", C.green], ["2 Moderate", C.amber], ["1 Alert", C.red]].map(([t, col]) => (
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

        {/* RIGHT FORM PANEL */}
        <div className="auth-panel auth-panel--form">

          <div className="silencio-photo-bg" />
          <div className="silencio-photo-tint" />

          <div className="silencio-content auth-form-card">
            {/* lock icon with subtle glow */}
            <div className="silencio-lock" style={{ width: 60, height: 60, borderRadius: 16, background: "#2a2510",
              display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 26,
              border: `1px solid ${C.line2}` }}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={C.yellow}
                strokeWidth="2" strokeLinecap="round">
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0110 0v4" />
              </svg>
            </div>

            {!sent ? (
              <>
                <h2 style={{ fontSize: 28, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Reset your password</h2>
                <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 8, lineHeight: 1.5 }}>
                  Enter the email linked to your account and we'll send a secure reset link.
                </p>

                <label className="form-label">EMAIL ADDRESS</label>
                <input className="input-field" type="email" value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !loading && handleSend()}
                  placeholder="librarian@tip.edu.ph" />

                {error && <div className="silencio-error" style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

                <button className="button-primary" onClick={handleSend} disabled={loading} style={{
                  cursor: loading ? "wait" : "pointer", opacity: loading ? 0.7 : 1 }}>
                  {loading ? "Sending…" : "Send reset link  →"}
                </button>
              </>
            ) : (
              <div className="silencio-success">
                <h2 style={{ fontSize: 28, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Check your email</h2>
                <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 10, lineHeight: 1.6 }}>
                  If an account exists for <b style={{ color: C.ink }}>{email}</b>, a reset link is on its way.
                  The link will expire in 30 minutes for security.
                </p>
                <div style={{ marginTop: 22, padding: "14px 16px", background: "rgba(61,220,132,.08)",
                  border: `1px solid rgba(61,220,132,.25)`, borderRadius: 12, fontSize: 13, color: C.green,
                  display: "flex", alignItems: "center", gap: 10 }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.green} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                  Reset link sent successfully
                </div>
                {fallbackUrl && (
                  <div style={{ marginTop: 18, padding: "14px 16px", background: "rgba(255, 212, 0, .08)",
                    border: `1px solid rgba(255, 212, 0, .25)`, borderRadius: 12, fontSize: 13, color: C.yellow,
                    lineHeight: 1.5, wordBreak: "break-word" }}>
                    <strong style={{ display: "block", marginBottom: 8 }}>No SMTP credentials configured.</strong>
                    Use this reset link for development testing:
                    <a href={fallbackUrl} target="_blank" rel="noreferrer" style={{ color: C.yellow, textDecoration: "underline", display: "block", marginTop: 6 }}>{fallbackUrl}</a>
                  </div>
                )}
              </div>
            )}

            <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 28 }}>
              <span className="silencio-link" onClick={() => navigate("/")}
                style={{ color: C.inkSoft, cursor: "pointer" }}>← Back to sign in</span>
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
