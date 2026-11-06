import { useCallback, useEffect, useRef, useState } from "react";
import { api, session, SESSION_EVENT } from "../lib/api";
import { T } from "../theme/tokens";

const TOAST_MS = 4000;
const POLL_MS = 15000;
const SEEN_KEY = "silencio_notifications_seen_at";

const TONE = {
  success: { accent: T.green, glow: "rgba(61,220,132,.18)" },
  error: { accent: T.red, glow: "rgba(255,77,79,.18)" },
  info: { accent: T.yellow, glow: "rgba(255,212,0,.16)" },
};

function readSeenAt() {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeSeenAt(value) {
  try {
    localStorage.setItem(SEEN_KEY, String(value));
  } catch { /* private mode — unread count just resets next load */ }
}

function timeAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// Listens for the `silencio:notify` events the pages already dispatch, and
// polls the server's in-app alert feed. Rendered above the router so it works
// on every page; renders nothing when signed out.
export default function NotificationHub() {
  const [toasts, setToasts] = useState([]);
  const [authed, setAuthed] = useState(() => session.isAuthenticated());
  const [feed, setFeed] = useState([]);
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(() => readSeenAt());
  const nextId = useRef(1);
  const authedRef = useRef(authed);

  const push = useCallback((message, type = "info") => {
    const id = nextId.current++;
    setToasts((current) => [...current, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id));
    }, TOAST_MS);
  }, []);

  useEffect(() => {
    const onNotify = (event) => {
      const { message, type } = event.detail || {};
      if (message) push(message, type);
    };
    window.addEventListener("silencio:notify", onNotify);
    return () => window.removeEventListener("silencio:notify", onNotify);
  }, [push]);

  useEffect(() => {
    const sync = () => {
      const next = session.isAuthenticated();
      if (authedRef.current === next) return;
      authedRef.current = next;
      setAuthed(next);
      if (!next) {
        setFeed([]);
        setOpen(false);
      }
    };
    window.addEventListener(SESSION_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SESSION_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    if (!authed) return undefined;
    let alive = true;

    const load = async () => {
      try {
        const { notifications } = await api.listNotifications();
        if (alive) setFeed(notifications);
      } catch {
        // A failed poll should never interrupt the page the user is on.
      }
    };

    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [authed]);

  const unread = feed.filter((n) => new Date(n.at).getTime() > seenAt).length;

  const toggle = () => {
    setOpen((wasOpen) => {
      if (!wasOpen) {
        const now = Date.now();
        writeSeenAt(now);
        setSeenAt(now);
      }
      return !wasOpen;
    });
  };

  return (
    <>
      <style>{`
        @keyframes silencioToastIn {
          from { opacity: 0; transform: translateY(12px); }
          to   { opacity: 1; transform: none; }
        }
        .silencio-toast { animation: silencioToastIn .22s ease both; }
        .silencio-bell:hover { border-color: ${T.line2}; }
      `}</style>

      {authed && (
        <div style={{ position: "fixed", top: 18, right: 18, zIndex: 1000 }}>
          <button
            className="silencio-bell"
            onClick={toggle}
            aria-label={`Alerts${unread ? ` (${unread} unread)` : ""}`}
            style={{
              position: "relative", width: 42, height: 42, borderRadius: 12,
              background: T.card, border: `1px solid ${T.line}`, color: T.ink,
              cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
              transition: "border-color .15s ease",
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke={unread ? T.yellow : T.inkSoft} strokeWidth="1.9"
              strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 16V11a6 6 0 10-12 0v5l-2 2v1h16v-1l-2-2z" />
              <path d="M10 20a2 2 0 004 0" />
            </svg>
            {unread > 0 && (
              <span style={{
                position: "absolute", top: -5, right: -5, minWidth: 18, height: 18,
                padding: "0 5px", borderRadius: 9, background: T.red, color: "#fff",
                fontSize: 11, fontWeight: 700, display: "flex",
                alignItems: "center", justifyContent: "center",
              }}>{unread > 9 ? "9+" : unread}</span>
            )}
          </button>

          {open && (
            <div style={{
              position: "absolute", top: 50, right: 0, width: 330, maxHeight: 420,
              overflowY: "auto", background: T.card, border: `1px solid ${T.line}`,
              borderRadius: 16, boxShadow: "0 24px 60px rgba(0,0,0,.45)", padding: 8,
            }}>
              <div style={{
                padding: "10px 12px 12px", fontSize: 12, fontWeight: 700,
                color: T.inkSoft, letterSpacing: ".06em",
              }}>RECENT ALERTS</div>

              {feed.length === 0 ? (
                <div style={{ padding: "14px 12px 18px", fontSize: 13, color: T.inkFaint }}>
                  No alerts yet.
                </div>
              ) : feed.map((n) => (
                <div key={n.id} style={{
                  padding: "11px 12px", borderRadius: 11, marginBottom: 4,
                  background: T.bg2, borderLeft: `3px solid ${n.resolved ? T.green : n.kind === "escalation" ? T.red : T.amber}`,
                }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: T.ink }}>
                    Table {n.table}
                    <span style={{ color: T.inkFaint, fontWeight: 500 }}> · {n.buildingId}</span>
                  </div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 3, lineHeight: 1.45 }}>
                    {n.kind === "escalation" ? "Still unaddressed" : "Noise alert"}
                    {n.resolved && " · handled"}
                  </div>
                  <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 4 }}>{timeAgo(n.at)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom-right so toasts never sit underneath the open alerts panel. */}
      <div style={{
        position: "fixed", bottom: 18, right: 18, zIndex: 1001,
        display: "flex", flexDirection: "column", gap: 10, pointerEvents: "none",
      }}>
        {toasts.map((toast) => {
          const tone = TONE[toast.type] || TONE.info;
          return (
            <div key={toast.id} className="silencio-toast" style={{
              minWidth: 240, maxWidth: 340, padding: "13px 16px", borderRadius: 13,
              background: T.card, border: `1px solid ${T.line}`,
              borderLeft: `3px solid ${tone.accent}`,
              boxShadow: `0 16px 40px rgba(0,0,0,.4), 0 0 0 4px ${tone.glow}`,
              color: T.ink, fontSize: 13, lineHeight: 1.45, pointerEvents: "auto",
            }}>
              {toast.message}
            </div>
          );
        })}
      </div>
    </>
  );
}
