import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-create.jpg";
import { T } from "../theme/tokens";
import AuthLayout, { PasswordField } from "../components/AuthLayout";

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
  const strengthColor = ["", T.red, T.amber, T.green][strength];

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
    <AuthLayout photo={libraryBg} title="Create a librarian account"
      subtitle="Staff accounts are open. Admin accounts need an access code from a Library Admin.">
      <label className="form-label" htmlFor="ca-name">Full name</label>
      <input id="ca-name" className="input-field" value={fullName} autoComplete="name"
        onChange={(e) => setFullName(e.target.value)} placeholder="Juan Dela Cruz" />

      <label className="form-label" htmlFor="ca-email">Email</label>
      <input id="ca-email" className="input-field" type="email" value={email} autoComplete="email"
        onChange={(e) => setEmail(e.target.value)} placeholder="librarian@tip.edu.ph" />

      <div className="form-label" id="ca-role">Role</div>
      <div className="auth-segment" role="group" aria-labelledby="ca-role">
        {["Staff", "Library Admin"].map((r) => (
          <button key={r} type="button" aria-pressed={role === r} onClick={() => setRole(r)}>{r}</button>
        ))}
      </div>

      {role === "Library Admin" && (
        <>
          <label className="form-label" htmlFor="ca-code">Admin access code</label>
          <input id="ca-code" className="input-field" type="password" value={adminCode} autoComplete="off"
            onChange={(e) => setAdminCode(e.target.value)} placeholder="From your Library Admin" />
          <div className="auth-hint">No code? Choose Staff — an admin can promote you later.</div>
        </>
      )}

      <label className="form-label" htmlFor="ca-password">Password</label>
      <PasswordField id="ca-password" value={password} onChange={setPassword}
        shown={showPw} onToggle={() => setShowPw(!showPw)} autoComplete="new-password" />
      {password ? (
        <div className="strength" aria-live="polite">
          <div className="strength__track">
            <div className="strength__bar" style={{ width: `${(strength / 3) * 100}%`, background: strengthColor }} />
          </div>
          <span className="strength__label" style={{ color: strengthColor }}>{strengthLabel}</span>
        </div>
      ) : (
        <div className="auth-hint">At least 10 characters, with upper- and lower-case letters, a number and a symbol.</div>
      )}

      <label className="form-label" htmlFor="ca-confirm">Confirm password</label>
      <PasswordField id="ca-confirm" value={confirm} onChange={setConfirm} shown={showPw} autoComplete="new-password" />

      <label className="auth-check" style={{ marginTop: 20, fontSize: 13, color: T.inkSoft }}>
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        I agree to the acceptable-use policy
      </label>

      {error && <div className="auth-error" role="alert">{error}</div>}

      <button type="button" className="auth-cta" onClick={handleCreate} disabled={loading}>
        {loading ? "Creating account…" : "Create account"}
      </button>

      <p className="auth-footer">
        Already have an account?{" "}
        <button type="button" className="auth-link" onClick={() => navigate("/")}>Sign in</button>
      </p>
    </AuthLayout>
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
