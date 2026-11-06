import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-forgot.jpg";
import tipLogo from "../assets/tip-logo.jpg";

const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(() => (token ? "" : "Invalid or missing reset token."));
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleReset = async () => {
    if (!token) {
      setError("Reset token is missing.");
      return;
    }
    if (!password || !confirm) {
      setError("Please enter and confirm your new password.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (password.length < 10) {
      setError("Password must be at least 10 characters.");
      return;
    }

    setError("");
    setLoading(true);
    try {
      await api.confirmPasswordReset(token, password);
      setSuccess(true);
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
        @keyframes scroll { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes pulse { 0%,100% { opacity: .45; transform: scale(1); } 50% { opacity: .9; transform: scale(1.2); } }
        @keyframes eq { 0%,100% { transform: scaleY(0.4); } 50% { transform: scaleY(1); } }
        @keyframes kenBurns { from { transform: scale(1.06); } to { transform: scale(1.12); } }
        .silencio-input { transition: border-color .18s ease, box-shadow .18s ease, background .18s ease; }
        .silencio-input:focus { border-color: ${C.yellow}; box-shadow: 0 0 0 3px rgba(255,212,0,.15); background: #17171B; outline: none; }
        .silencio-primary { transition: transform .15s ease, box-shadow .2s ease, opacity .2s ease; }
        .silencio-primary:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 22px rgba(255,212,0,.28); }
        .silencio-primary:active:not(:disabled) { transform: translateY(0); }
        .silencio-link { transition: color .15s ease; }
        .silencio-link:hover { color: #FFE34D; }
        .silencio-error { animation: slideIn .22s ease both; }
        .silencio-success { animation: fadeUp .35s ease both; }
        .silencio-photo-bg { position: absolute; inset: 0; background-image: url(${libraryBg}); background-size: cover; background-position: center; opacity: 0.5; animation: kenBurns 30s ease-in-out infinite; }
        .silencio-photo-tint { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(11,11,13,.55) 0%, rgba(11,11,13,.15) 50%, rgba(11,11,13,.55) 100%), linear-gradient(180deg, rgba(11,11,13,.2) 0%, rgba(11,11,13,.1) 50%, rgba(11,11,13,.35) 100%); pointer-events: none; }
      `}</style>

      <div className="auth-page silencio-page" style={{ background: C.bg, color: C.ink, fontFamily: "Plus Jakarta Sans, Segoe UI, sans-serif" }}>
        <div className="auth-panel auth-panel--brand" style={{ background: C.bg2, borderRight: `1px solid ${C.line}` }}>
          <div className="silencio-photo-bg" />
          <div className="silencio-photo-tint" />
          <div className="silencio-content" style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-between" }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 40 }}>
                <div style={{ width: 72, height: 72, borderRadius: 14, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", background: "transparent" }}>
                  <img src={tipLogo} alt="T.I.P. logo" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                </div>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Silencio</div>
                  <div style={{ fontSize: 13, color: C.inkFaint, display: "flex", alignItems: "center", gap: 6 }}>T.I.P. QC Library</div>
                </div>
              </div>
              <div style={{ marginTop: 40, maxWidth: 420 }}>
                <h1 style={{ fontSize: 40, fontWeight: 700, lineHeight: 1.15 }}>Reset your account password</h1>
                <p style={{ fontSize: 15, color: C.inkSoft, marginTop: 18, lineHeight: 1.6 }}>
                  Enter a new secure password to restore access to your Library Admin dashboard.
                </p>
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, marginBottom: 28, fontSize: 12, color: C.inkSoft }}>
              <span>Secure reset</span>
              <span style={{ color: C.yellow }}>•</span>
              <span>Link expires in 30 minutes</span>
            </div>
          </div>
        </div>

        <div className="auth-panel auth-panel--form">
          <div className="silencio-content auth-form-card">
            {success ? (
              <div className="silencio-success">
                <h2 style={{ fontSize: 28, fontWeight: 700 }}>Password reset complete</h2>
                <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 10 }}>You can now sign in with your new password.</p>
                <button className="button-primary" onClick={() => navigate("/")} style={{ marginTop: 28 }}>
                  Back to sign in
                </button>
              </div>
            ) : (
              <>
                <h2 style={{ fontSize: 28, fontWeight: 700 }}>Set a new password</h2>
                <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 8, lineHeight: 1.5 }}>
                  Enter a strong new password to complete password recovery.
                </p>

                {error && <div className="silencio-error" style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

                <label className="form-label">NEW PASSWORD</label>
                <input className="input-field" type="password" value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="**********" />

                <label className="form-label">CONFIRM NEW PASSWORD</label>
                <input className="input-field" type="password" value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="**********" />

                <button className="button-primary" onClick={handleReset} disabled={loading} style={{ marginTop: 18 }}>
                  {loading ? "Resetting…" : "Reset password"}
                </button>

                <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 22 }}>
                  <span className="silencio-link" style={{ cursor: "pointer" }} onClick={() => navigate("/")}>← Back to sign in</span>
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
