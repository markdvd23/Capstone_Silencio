import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { T } from "../theme/tokens";

// Fallback if the outcome list can't be fetched — staff can still resolve an
// alert rather than being blocked by a failed request. The server validates
// whatever is submitted, so a stale list here can never write a bad value.
const FALLBACK_OUTCOMES = [
  { id: "already_quiet", label: "Quiet again on its own", falseAlarm: false },
  { id: "announcement_made", label: "Announcement from the desk", falseAlarm: false },
  { id: "staff_approached", label: "Spoke to the table", falseAlarm: false },
  { id: "escalated_to_guard", label: "Escalated to security", falseAlarm: false },
  { id: "equipment_noise", label: "Equipment / aircon noise", falseAlarm: true },
  { id: "false_alarm", label: "False alarm", falseAlarm: true },
];

let cachedOutcomes = null;

// Shared by the Live Monitor and Alerts pages so both record the same thing.
export default function ResolveAlertForm({ onConfirm, onCancel, busy, error }) {
  const [outcomes, setOutcomes] = useState(() => cachedOutcomes || FALLBACK_OUTCOMES);
  const [selected, setSelected] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (cachedOutcomes) return undefined;
    let alive = true;
    (async () => {
      try {
        const { outcomes: fetched } = await api.listViolationOutcomes();
        if (!alive || !fetched?.length) return;
        cachedOutcomes = fetched.map((o) => ({
          id: o.id,
          label: o.label,
          falseAlarm: o.counts_as_false_alarm,
        }));
        setOutcomes(cachedOutcomes);
      } catch {
        // Keep the fallback list.
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <div style={{
      marginTop: 12, padding: 16, borderRadius: 14,
      background: T.bg2, border: `1px solid ${T.line}`,
    }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em" }}>
        WHAT RESOLVED THIS?
        <span style={{ color: T.inkFaint, fontWeight: 500, letterSpacing: 0 }}> (required)</span>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {outcomes.map((o) => {
          const active = selected === o.id;
          const accent = o.falseAlarm ? T.amber : T.yellow;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => setSelected(o.id)}
              style={{
                padding: "9px 14px", borderRadius: 999, fontSize: 13, fontWeight: 600,
                cursor: "pointer", transition: "all .15s ease",
                background: active ? accent : T.card,
                color: active ? "#0B0B0D" : T.inkSoft,
                border: `1px solid ${active ? accent : T.line2}`,
              }}
            >
              {o.label}
            </button>
          );
        })}
      </div>

      <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em", marginTop: 18 }}>
        NOTES <span style={{ color: T.inkFaint, fontWeight: 500, letterSpacing: 0 }}>(optional)</span>
      </div>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Anything worth remembering about this alert"
        rows={2}
        style={{
          width: "100%", marginTop: 8, padding: "10px 12px", borderRadius: 10,
          background: T.card, color: T.ink, border: `1px solid ${T.line2}`,
          fontSize: 13, fontFamily: "inherit", resize: "vertical", outline: "none",
        }}
      />

      {error && <div style={{ color: T.red, fontSize: 13, marginTop: 10 }}>{error}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 14 }}>
        <button
          type="button"
          onClick={onCancel}
          style={{
            padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 600,
            background: "transparent", color: T.inkSoft,
            border: `1px solid ${T.line2}`, cursor: "pointer",
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !selected}
          onClick={() => onConfirm(selected, note.trim())}
          style={{
            padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 700,
            background: selected ? T.yellow : T.line2,
            color: selected ? "#0B0B0D" : T.inkFaint,
            border: "none",
            cursor: busy ? "wait" : selected ? "pointer" : "not-allowed",
            opacity: busy ? 0.7 : 1,
          }}
        >
          {busy ? "Saving…" : "Confirm — mark handled"}
        </button>
      </div>
    </div>
  );
}
