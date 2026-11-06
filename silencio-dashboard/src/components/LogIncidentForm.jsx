
import { useState } from "react";
import { T } from "../theme/tokens";

const SOURCES = [
  { id: "student_complaint", label: "Student complained" },
  { id: "staff_observation", label: "I noticed it" },
  { id: "other", label: "Other" },
];

const SEVERITIES = [
  { id: "low", label: "Minor", color: T.green },
  { id: "medium", label: "Moderate", color: T.amber },
  { id: "high", label: "Serious", color: T.red },
];

const ACTIONS = [
  { id: "announcement_made", label: "Announcement from the desk" },
  { id: "staff_approached", label: "Spoke to the table" },
  { id: "escalated_to_guard", label: "Escalated to security" },
  { id: "already_quiet", label: "Resolved itself" },
];

function Chips({ options, value, onChange, accentKey }) {
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 9, flexWrap: "wrap" }}>
      {options.map((o) => {
        const active = value === o.id;
        const accent = accentKey ? o.color : T.yellow;
        return (
          <button key={o.id} type="button" onClick={() => onChange(active ? "" : o.id)} style={{
            padding: "9px 14px", borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: "pointer",
            background: active ? accent : T.card,
            color: active ? "#0B0B0D" : T.inkSoft,
            border: `1px solid ${active ? accent : T.line2}`,
          }}>{o.label}</button>
        );
      })}
    </div>
  );
}

function Label({ children, hint }) {
  return (
    <div style={{ fontSize: 12, fontWeight: 700, color: T.inkSoft, letterSpacing: ".05em", marginTop: 18 }}>
      {children}{hint && <span style={{ color: T.inkFaint, fontWeight: 500, letterSpacing: 0 }}> {hint}</span>}
    </div>
  );
}

// For noise the sensors never saw. Tables without a node, a complaint at the
// desk, a one-off disturbance — all invisible to the pipeline otherwise.
export default function LogIncidentForm({ nodes = [], onConfirm, onCancel, busy, error }) {
  const [location, setLocation] = useState("");
  const [source, setSource] = useState("student_complaint");
  const [severity, setSeverity] = useState("medium");
  const [outcome, setOutcome] = useState("");
  const [description, setDescription] = useState("");

  const canSubmit = location.trim() && description.trim();
  const matchedNode = nodes.find((n) => n.table === location.trim());

  return (
    <div style={{
      background: T.card, border: `1px solid ${T.line}`, borderRadius: 20,
      padding: 22, marginBottom: 22,
    }}>
      <div style={{ fontSize: 17, fontWeight: 700, fontFamily: "Space Grotesk", color: T.ink }}>
        Log an incident
      </div>
      <p style={{ fontSize: 13, color: T.inkSoft, marginTop: 6, lineHeight: 1.5, maxWidth: 620 }}>
        For noise the sensors didn't catch — a table with no unit, a complaint at the desk,
        a disturbance that ended before it triggered an alert.
      </p>

      <Label hint="(required)">WHERE</Label>
      <div style={{ display: "flex", gap: 7, marginTop: 9, flexWrap: "wrap" }}>
        {nodes.map((n) => (
          <button key={n.id} type="button" onClick={() => setLocation(n.table)} style={{
            padding: "7px 12px", borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: "pointer",
            background: location === n.table ? "rgba(255,212,0,.14)" : T.bg2,
            color: location === n.table ? T.yellow : T.inkSoft,
            border: `1px solid ${location === n.table ? "rgba(255,212,0,.45)" : T.line2}`,
          }}>{n.table}</button>
        ))}
      </div>
      <input
        className="input-field"
        value={location}
        onChange={(e) => setLocation(e.target.value)}
        placeholder="Table or area — e.g. T-07, or “near the reference shelves”"
        style={{ marginTop: 10, fontSize: 13 }}
      />
      {location.trim() && !matchedNode && (
        <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 6 }}>
          No sensor at this location — logged as an unmonitored area.
        </div>
      )}

      <Label>HOW DID YOU FIND OUT</Label>
      <Chips options={SOURCES} value={source} onChange={(v) => setSource(v || "staff_observation")} />

      <Label>HOW BAD</Label>
      <Chips options={SEVERITIES} value={severity} onChange={(v) => setSeverity(v || "medium")} accentKey />

      <Label hint="(optional)">WHAT YOU DID</Label>
      <Chips options={ACTIONS} value={outcome} onChange={setOutcome} />

      <Label hint="(required)">WHAT HAPPENED</Label>
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
        placeholder="A group of five were talking loudly near the windows for about ten minutes."
        style={{
          width: "100%", marginTop: 9, padding: "11px 13px", borderRadius: 11,
          background: T.bg2, color: T.ink, border: `1px solid ${T.line2}`,
          fontSize: 13, fontFamily: "inherit", resize: "vertical", outline: "none",
        }}
      />

      {error && <div style={{ color: T.red, fontSize: 13, marginTop: 12 }}>{error}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
        <button type="button" onClick={onCancel} style={{
          padding: "11px 20px", borderRadius: 11, fontSize: 13, fontWeight: 600,
          background: "transparent", color: T.inkSoft, border: `1px solid ${T.line2}`, cursor: "pointer",
        }}>Cancel</button>
        <button
          type="button"
          disabled={busy || !canSubmit}
          onClick={() => onConfirm({
            location: location.trim(),
            node_id: matchedNode?.id || null,
            source,
            severity,
            outcome: outcome || null,
            description: description.trim(),
          })}
          style={{
            padding: "11px 20px", borderRadius: 11, fontSize: 13, fontWeight: 700,
            background: canSubmit ? T.yellow : T.line2,
            color: canSubmit ? "#0B0B0D" : T.inkFaint,
            border: "none", cursor: busy ? "wait" : canSubmit ? "pointer" : "not-allowed",
          }}
        >{busy ? "Saving…" : "Log incident"}</button>
      </div>
    </div>
  );
}
