import { T } from "../theme/tokens";
import { SectionTitle } from "./DashboardLayout";

// How loud each table's room is right now, and the limit that follows from it.
// Shown so the adaptive behaviour is auditable: a librarian (or a panel) can
// see why a table did or did not turn red, in numbers.
//
// Replaces an hourly profile learned over fourteen days. That learned too
// slowly for a library that fills up over a morning, and learned the wrong
// thing whenever a node was moved between rooms.
const SOURCE_META = {
  adaptive: { color: T.yellow, label: "Raised for a busy room" },
  fixed: { color: T.green, label: "Room is quiet — base limit" },
  learning: { color: T.line2, label: "Learning the room" },
};

export default function RoomAdaptation({ nodes = [], baseThreshold }) {
  return (
    <div className="an-card" style={{ background: T.card, borderRadius: 20, padding: 22, border: `1px solid ${T.line}`, marginBottom: 16 }}>
      <SectionTitle>How loud each room is right now</SectionTitle>

      <p style={{ fontSize: 13, color: T.inkSoft, marginTop: -8, marginBottom: 18, lineHeight: 1.55, maxWidth: 720 }}>
        Each table measures its room's background — the quietest tenth of its last ten minutes —
        and alerts only on conversation at least 5 dB above it. A busy library raises the bar so
        other tables' talk doesn't count; a quiet one lowers it back, never below the configured
        limit of <strong style={{ color: T.ink }}>{baseThreshold} dBA</strong>.
      </p>

      {nodes.length === 0 ? (
        <div style={{ fontSize: 13, color: T.inkFaint }}>No devices in this building yet.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12 }}>
          {nodes.map((n) => {
            const meta = SOURCE_META[n.thresholdSource] || SOURCE_META.learning;
            const hasFloor = Number.isFinite(n.baselineDba) && n.online !== false;
            return (
              <div key={n.id} style={{ border: `1px solid ${T.line}`, borderRadius: 14, padding: 14 }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>
                  {n.table}
                  {n.zone && <span style={{ color: T.inkFaint, fontWeight: 500 }}> · {n.zone}</span>}
                </div>
                <div style={{ display: "flex", gap: 18, marginTop: 10 }}>
                  <div>
                    <div style={{ fontSize: 11, color: T.inkFaint }}>Room background</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: T.ink }}>
                      {hasFloor ? n.baselineDba : "—"}<span style={{ fontSize: 12, color: T.inkFaint }}> dBA</span>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: T.inkFaint }}>Alert limit</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: meta.color }}>
                      {n.effectiveThreshold}<span style={{ fontSize: 12, color: T.inkFaint }}> dBA</span>
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 10, fontSize: 12, color: T.inkSoft }}>
                  <span style={{ width: 9, height: 9, borderRadius: 3, background: meta.color }} />
                  {hasFloor ? meta.label : "No recent readings"}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
