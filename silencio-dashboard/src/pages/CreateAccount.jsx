import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-create.jpg";
import tipLogo from "../assets/tip-logo.jpg";

const C = {
  bg: "#0B0B0D", bg2: "#141417", card: "#17171B", line: "#26262C", line2: "#323239",
  ink: "#F4F4F5", inkSoft: "#A1A1AA", inkFaint: "#6B6B73",
  yellow: "#FFD400", green: "#3DDC84", amber: "#FFB020", red: "#FF4D4F",
};

export default function CreateAccount() {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  // Staff by default: admin needs the access code, so defaulting to it would
  // make every ordinary sign-up fail until the user noticed the toggle.
  const [role, setRole] = useState("Staff");
  const [adminCode, setAdminCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const strength = scorePassword(password);
  const strengthLabel = ["", "Weak", "Fair", "Strong"][strength];
  const strengthColor = ["", C.red, C.amber, C.green][strength];

  const handleCreate = async () => {
    const trimmedName = fullName.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail);
    const passwordValid = typeof password === "string" && password.length >= 10 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);

    if (!trimmedName || !normalizedEmail || !password || !confirm) {
      setError("Please fill in all fields."); return;
    }
    if (!emailValid) {
      setError("Please enter a valid email address."); return;
    }
    if (password !== confirm) {
      setError("Passwords do not match."); return;
    }
    if (!passwordValid) {
      setError("Password must be at least 10 characters and include uppercase, lowercase, a number, and a symbol."); return;
    }
    if (role === "Library Admin" && !adminCode.trim()) {
      setError("Enter the admin access code, or sign up as Staff."); return;
    }
    if (!agree) {
      setError("Please agree to the acceptable-use policy."); return;
    }
    setError(""); setLoading(true);
    try {
      await api.signup({
        full_name: trimmedName, email: normalizedEmail, password, role,
        ...(role === "Library Admin" ? { admin_code: adminCode.trim() } : {}),
      });
      window.dispatchEvent(new CustomEvent("silencio:notify", { detail: { message: "Account created successfully. Please log in.", type: "success" } }));
      navigate("/");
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
        @keyframes kenBurns { from { transform: scale(1.05) translate(0, 0); } to { transform: scale(1.12) translate(-1%, -1%); } }

        .silencio-page { animation: fadeUp .6s ease both; }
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
        .silencio-logo { transition: transform .25s ease, box-shadow .25s ease; }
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
          position: absolute; inset: 0;
          background-image: url(${libraryBg});
          background-size: cover;
          background-position: center;
          opacity: 0.25;
          animation: kenBurns 30s ease-in-out infinite alternate;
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

        {/* RIGHT FORM PANEL — with library photo behind */}
        <div className="auth-panel auth-panel--form">

          <div className="silencio-photo-bg" />
          <div className="silencio-photo-tint" />

          <div className="silencio-content auth-form-card">
            <h2 style={{ fontSize: 30, fontWeight: 700, fontFamily: "Space Grotesk, sans-serif" }}>Create your account</h2>
            <p style={{ fontSize: 14, color: C.inkSoft, marginTop: 6 }}>Request librarian access to Silencio</p>

            <label className="form-label">FULL NAME</label>
            <input className="input-field" value={fullName} onChange={(e) => setFullName(e.target.value)}
              placeholder="Juan Dela Cruz" />

            <label className="form-label">EMAIL ADDRESS</label>
            <input className="input-field" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="librarian@tip.edu.ph" />

            <label className="form-label">ROLE</label>
            <div style={{ display: "flex", background: "#141417", border: `1px solid ${C.line2}`,
              borderRadius: 14, padding: 4, gap: 4 }}>
              {["Staff", "Library Admin"].map((r) => (
                <button key={r} type="button" onClick={() => setRole(r)} style={{
                  flex: 1, padding: 12, borderRadius: 12, border: "none", cursor: "pointer",
                  fontSize: 14, fontWeight: role === r ? 700 : 500,
                  background: role === r ? C.yellow : "transparent",
                  color: role === r ? C.bg : C.inkSoft,
                  transition: "background .15s ease, color .15s ease" }}>{r}</button>
              ))}
            </div>

            {role === "Library Admin" && (
              <>
                <label className="form-label">ADMIN ACCESS CODE</label>
                <input className="input-field" type="password" value={adminCode}
                  onChange={(e) => setAdminCode(e.target.value)} autoComplete="off"
                  placeholder="Code from your Library Admin" />
                <div style={{ marginTop: 8, fontSize: 12, color: C.inkSoft, lineHeight: 1.5 }}>
                  Admin accounts need the access code. No code? Choose Staff — an admin can promote you later.
                </div>
              </>
            )}

            <label className="form-label">PASSWORD</label>
            <div style={{ position: "relative" }}>
              <input className="input-field" type={showPw ? "text" : "password"} value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="••••••••"
                style={{ paddingRight: 64 }} />
              {/* Not "small-link": inside .auth-panel--form that class is forced to
                  width:100%, which stretched this button over the whole box and
                  swallowed every click, so the password field could not be typed in. */}
              <button type="button" className="silencio-link" onClick={() => setShowPw(!showPw)} style={{
                position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)",
                background: "none", border: "none", padding: 0,
                color: C.yellow, cursor: "pointer", fontSize: 13, fontWeight: 700 }}>
                {showPw ? "Hide" : "Show"}
              </button>
            </div>

            <label className="form-label">CONFIRM PASSWORD</label>
            <input className="input-field" type={showPw ? "text" : "password"} value={confirm}
              onChange={(e) => setConfirm(e.target.value)} placeholder="••••••••" />

            {password && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
              <div style={{ flex: 1, height: 5, background: "#232328", borderRadius: 5 }}>
                <div style={{ width: (strength / 3) * 100 + "%", height: "100%",
                  background: strengthColor, borderRadius: 5, transition: "width .3s ease, background .3s ease" }} />
              </div>
              <span style={{ fontSize: 11, color: strengthColor, fontWeight: 600 }}>{strengthLabel}</span>
            </div>
            )}
            <div style={{ marginTop: 12, fontSize: 12, color: C.inkSoft, lineHeight: 1.5 }}>
              Password must be at least 10 characters and include upper-case, lower-case, numbers, and symbols.
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13,
              color: C.inkSoft, marginTop: 16, cursor: "pointer" }}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)}
                style={{ accentColor: C.yellow, width: 16, height: 16 }} />
              I agree to the acceptable-use policy
            </label>

            {error && <div className="silencio-error" style={{ color: C.red, fontSize: 13, marginTop: 14 }}>{error}</div>}

            <button className="button-primary" onClick={handleCreate} disabled={loading} style={{
              width: "100%", marginTop: 20, padding: 15, borderRadius: 13, border: "none",
              cursor: loading ? "wait" : "pointer", opacity: loading ? 0.7 : 1 }}>
              {loading ? "Creating account…" : "Create account  →"}
            </button>

            <p style={{ textAlign: "center", fontSize: 13, color: C.inkSoft, marginTop: 24 }}>
              Already have an account?{" "}
              <span className="silencio-link" onClick={() => navigate("/")}
                style={{ color: C.yellow, fontWeight: 600, cursor: "pointer" }}>Sign in</span>
            </p>
          </div>
        </div>
      </div>
    </>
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

function Wave({ color, thickness }) {
  return (
    <path
      d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
      fill="none" stroke={color} strokeWidth={thickness} strokeLinecap="round"
    />
  );
}
