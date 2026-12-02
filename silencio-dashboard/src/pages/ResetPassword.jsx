import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-forgot.jpg";
import AuthLayout, { PasswordField } from "../components/AuthLayout";

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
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

  if (success) {
    return (
      <AuthLayout photo={libraryBg} title="Password changed" subtitle="Sign in with your new password.">
        <button type="button" className="auth-cta" onClick={() => navigate("/")}>Go to sign in</button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout photo={libraryBg} title="Set a new password"
      subtitle="At least 10 characters, with upper- and lower-case letters, a number and a symbol.">
      <label className="form-label" htmlFor="rp-password">New password</label>
      <PasswordField id="rp-password" value={password} onChange={setPassword}
        shown={showPw} onToggle={() => setShowPw(!showPw)} autoComplete="new-password" />

      <label className="form-label" htmlFor="rp-confirm">Confirm new password</label>
      <PasswordField id="rp-confirm" value={confirm} onChange={setConfirm} shown={showPw} autoComplete="new-password" />

      {error && <div className="auth-error" role="alert">{error}</div>}

      <button type="button" className="auth-cta" onClick={handleReset} disabled={loading}>
        {loading ? "Saving…" : "Save new password"}
      </button>

      <p className="auth-footer">
        <button type="button" className="auth-link" onClick={() => navigate("/")}>Back to sign in</button>
      </p>
    </AuthLayout>
  );
}
