import { useState } from "react";
import { T } from "../theme/tokens";

const DURATIONS = [15, 30, 60, 120];

// Common reasons as one-tap chips — staff shouldn't have to type during a busy
// shift — but the field stays editable for anything not listed.
const COMMON_REASONS = [
  "Group study booked",
  "Cleaning in progress",
  "Maintenance work",
  "Library event",
  "Sensor misreading",
];

export default function SnoozeForm({ table, onConfirm, onCancel, busy, error }) {
  const [minutes, setMinutes] = useState(30);
  const [reason, setReason] = useState("");

  return (
    <div style={{
      marginTop: 12, padding: 16, borderRadius: 14,
      background: T.bg2, border: `1px solid ${T.line}`,
    }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em" }}>
        SNOOZE {table} FOR
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 11, flexWrap: "wrap" }}>
        {DURATIONS.map((m) => {
          const active = minutes === m;
          return (
            <button key={m} type="button" onClick={() => setMinutes(m)} style={{
              padding: "9px 16px", borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: "pointer",
              background: active ? T.yellow : T.card,
              color: active ? "#0B0B0D" : T.inkSoft,
              border: `1px solid ${active ? T.yellow : T.line2}`,
            }}>{m < 60 ? `${m} min` : `${m / 60} hr${m > 60 ? "s" : ""}`}</button>
          );
        })}
      </div>

      <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em", marginTop: 18 }}>
        REASON <span style={{ color: T.inkFaint, fontWeight: 500, letterSpacing: 0 }}>(required)</span>
      </div>
      <div style={{ display: "flex", gap: 7, marginTop: 9, flexWrap: "wrap" }}>
        {COMMON_REASONS.map((r) => (
          <button key={r} type="button" onClick={() => setReason(r)} style={{
            padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer",
            background: reason === r ? "rgba(255,212,0,.14)" : T.card,
            color: reason === r ? T.yellow : T.inkSoft,
            border: `1px solid ${reason === r ? "rgba(255,212,0,.45)" : T.line2}`,
          }}>{r}</button>
        ))}
      </div>
      <input
        className="input-field"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Why is this table expected to be loud?"
        style={{ marginTop: 10, fontSize: 13 }}
      />

      {error && <div style={{ color: T.red, fontSize: 13, marginTop: 10 }}>{error}</div>}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: T.inkFaint }}>
          Levels keep recording — only alerts pause.
        </span>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" onClick={onCancel} style={{
            padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 600,
            background: "transparent", color: T.inkSoft, border: `1px solid ${T.line2}`, cursor: "pointer",
          }}>Cancel</button>
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(minutes, reason.trim())}
            style={{
              padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 700,
              background: reason.trim() ? T.yellow : T.line2,
              color: reason.trim() ? "#0B0B0D" : T.inkFaint,
              border: "none", cursor: busy ? "wait" : reason.trim() ? "pointer" : "not-allowed",
            }}
          >{busy ? "Snoozing…" : "Snooze"}</button>
        </div>
      </div>
    </div>
  );
}
