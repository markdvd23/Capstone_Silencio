import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, session } from "../lib/api";
import libraryBg from "../assets/library.jpg";
import AuthLayout, { PasswordField } from "../components/AuthLayout";

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSignIn = async () => {
    if (!email || !password) {
      setError("Please enter both your email and password.");
      return;
    }
    if (mfaRequired && !mfaCode) {
      setError("Please enter your MFA code.");
      return;
    }
    setError(""); setLoading(true);
    try {
      const result = await api.login({
        email,
        password,
        mfa_code: mfaCode,
        mfa_token: challengeToken,
      });
      if (result.mfa_required) {
        setMfaRequired(true);
        setChallengeToken(result.challenge_token);
        setError("Enter the 6-digit code from your authenticator app.");
        return;
      }
      session.save(result.user, result.token);
      window.dispatchEvent(new CustomEvent("silencio:notify", { detail: { message: "Logged in successfully.", type: "success" } }));
      navigate(result.user?.role === "Library Admin" ? "/overview" : "/monitor");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const onKeyDown = (e) => { if (e.key === "Enter" && !loading) handleSignIn(); };

  return (
    <AuthLayout photo={libraryBg} title="Sign in to Silencio"
      subtitle="For T.I.P. QC Library staff and administrators.">
      <label className="form-label" htmlFor="login-email">Email</label>
      <input id="login-email" className="input-field" type="email" value={email} autoComplete="email"
        onChange={(e) => setEmail(e.target.value)} onKeyDown={onKeyDown} placeholder="librarian@tip.edu.ph" />

      <label className="form-label" htmlFor="login-password">Password</label>
      <PasswordField id="login-password" value={password} onChange={setPassword} onKeyDown={onKeyDown}
        shown={showPw} onToggle={() => setShowPw(!showPw)} autoComplete="current-password" />

      {mfaRequired && (
        <>
          <label className="form-label" htmlFor="login-mfa">Authenticator code</label>
          <input id="login-mfa" className="input-field" inputMode="numeric" autoComplete="one-time-code"
            value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} onKeyDown={onKeyDown} placeholder="123456" />
        </>
      )}

      <div className="auth-row">
        <label className="auth-check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember me
        </label>
        <button type="button" className="auth-link" onClick={() => navigate("/forgot-password")}>Forgot password?</button>
      </div>

      {error && <div className="auth-error" role="alert">{error}</div>}

      <button type="button" className="auth-cta" onClick={handleSignIn} disabled={loading}>
        {loading ? "Signing in…" : "Sign in"}
      </button>

      <p className="auth-footer">
        No account yet?{" "}
        <button type="button" className="auth-link" onClick={() => navigate("/create-account")}>Create one</button>
      </p>
    </AuthLayout>
  );
}
