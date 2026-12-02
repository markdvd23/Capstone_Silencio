import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import libraryBg from "../assets/library-forgot.jpg";
import AuthLayout from "../components/AuthLayout";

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
      // Only ever present when the browser is on the server's own machine
      // (local development without email); the server withholds it otherwise.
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

  const back = (
    <p className="auth-footer">
      <button type="button" className="auth-link" onClick={() => navigate("/")}>Back to sign in</button>
    </p>
  );

  if (sent) {
    return (
      <AuthLayout photo={libraryBg} title="Check your email"
        subtitle={`If an account exists for ${email}, we've sent it a reset link. It expires in 30 minutes.`}>
        <div className="auth-hint" style={{ marginTop: 16 }}>
          No email after a few minutes? Check spam, or ask a Library Admin to reset your password from the Users page.
        </div>
        {fallbackUrl && (
          <div className="auth-hint" style={{ marginTop: 16, wordBreak: "break-word" }}>
            Email isn’t set up on this server, so here is the link (shown only on the server’s own computer):{" "}
            <a href={fallbackUrl} className="auth-link">{fallbackUrl}</a>
          </div>
        )}
        {back}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout photo={libraryBg} title="Reset your password"
      subtitle="Enter your account email and we'll send you a link to set a new password.">
      <label className="form-label" htmlFor="fp-email">Email</label>
      <input id="fp-email" className="input-field" type="email" value={email} autoComplete="email"
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !loading && handleSend()}
        placeholder="librarian@tip.edu.ph" />

      {error && <div className="auth-error" role="alert">{error}</div>}

      <button type="button" className="auth-cta" onClick={handleSend} disabled={loading}>
        {loading ? "Sending…" : "Send reset link"}
      </button>
      {back}
    </AuthLayout>
  );
}
