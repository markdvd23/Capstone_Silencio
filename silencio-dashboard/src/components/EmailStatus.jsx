import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { T } from "../theme/tokens";
import { SectionTitle } from "./DashboardLayout";

const FIELD_META = {
  set: { color: T.green, label: "set" },
  missing: { color: T.red, label: "not set" },
  placeholder: { color: T.amber, label: "still a placeholder" },
};

// Shows whether Silencio can actually send mail, and lets an admin prove it
// with a real message rather than trusting the config.
export default function EmailStatus() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await api.getEmailStatus();
        if (alive) setStatus(s);
      } catch (e) {
        if (alive) setError(e.message);
      }
    })();
    return () => { alive = false; };
  }, []);

  const sendTest = async () => {
    setSending(true);
    setResult("");
    setError("");
    try {
      const r = await api.sendTestEmail();
      setResult(`Sent to ${r.sentTo}. Check the inbox (and spam).`);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  };

  if (error && !status) {
    return (
      <div className="st-card" style={{ background: T.card, borderRadius: 20, padding: 22, border: `1px solid ${T.line}`, marginBottom: 16 }}>
        <SectionTitle>Email delivery</SectionTitle>
        <div style={{ color: T.red, fontSize: 13 }}>{error}</div>
      </div>
    );
  }
  if (!status) return null;

  const ok = status.configured;

  return (
    <div className="st-card" style={{ background: T.card, borderRadius: 20, padding: 22, border: `1px solid ${T.line}`, marginBottom: 16 }}>
      <SectionTitle right={
        <button onClick={sendTest} disabled={sending} style={{
          padding: "9px 16px", borderRadius: 11, fontSize: 12, fontWeight: 700,
          background: ok ? T.yellow : T.card, color: ok ? T.bg : T.inkFaint,
          border: `1px solid ${ok ? T.yellow : T.line2}`,
          cursor: sending ? "wait" : "pointer",
        }}>{sending ? "Sending…" : "Send test email"}</button>
      }>Email delivery</SectionTitle>

      <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 16 }}>
        <span style={{ width: 11, height: 11, borderRadius: "50%", background: ok ? T.green : T.red }} />
        <span style={{ fontSize: 15, fontWeight: 700, color: ok ? T.green : T.red }}>
          {ok ? "Working" : "Not configured"}
        </span>
        <span style={{ fontSize: 13, color: T.inkSoft }}>
          {ok
            ? `sending as ${status.from}`
            : "password resets and noise alerts will not send"}
        </span>
      </div>

      <div style={{ display: "grid", gap: 7 }}>
        {status.fields.map((f) => {
          const meta = FIELD_META[f.status] || FIELD_META.missing;
          return (
            <div key={f.key} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span style={{ color: T.inkSoft, fontFamily: "monospace" }}>{f.key}</span>
              <span style={{ color: meta.color, fontWeight: 600 }}>{meta.label}</span>
            </div>
          );
        })}
      </div>

      {!ok && (
        <div style={{
          marginTop: 16, padding: "13px 16px", borderRadius: 13,
          background: "rgba(255,176,32,.08)", border: "1px solid rgba(255,176,32,.28)",
          fontSize: 13, color: T.ink, lineHeight: 1.6,
        }}>
          Set these in <code style={{ color: T.yellow }}>silencio-backend/.env</code>, then restart the backend.
          <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 7 }}>
            For Gmail: turn on 2-Step Verification, create an <strong>App Password</strong>,
            and use that 16-character code as <code>EMAIL_SMTP_PASS</code> — your normal
            Gmail password will not work.
          </div>
        </div>
      )}

      {result && (
        <div style={{
          marginTop: 14, padding: "11px 14px", borderRadius: 11,
          background: "rgba(61,220,132,.10)", border: "1px solid rgba(61,220,132,.30)",
          fontSize: 13, color: T.ink,
        }}>{result}</div>
      )}
      {error && status && (
        <div style={{
          marginTop: 14, padding: "11px 14px", borderRadius: 11,
          background: "rgba(255,77,79,.08)", border: "1px solid rgba(255,77,79,.28)",
          fontSize: 13, color: T.ink, lineHeight: 1.5,
        }}>{error}</div>
      )}
    </div>
  );
}
