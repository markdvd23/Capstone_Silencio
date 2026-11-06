import { useNavigate } from "react-router-dom";
import DashboardLayout, { SectionTitle, LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import { useBuilding } from "../context/BuildingContext";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { T } from "../theme/tokens";

// The admin console, deliberately NOT a second live view.
//
// This page used to lead with the loudest table and a status mix, which is what
// Live Monitor already shows — and Live Monitor shows it better, because from
// there you can actually act on it. Two pages answering the same question meant
// an admin met the same numbers twice and could do less with them the second
// time.
//
// The question here is the one only an admin has: is the system working, and is
// the team keeping up? Nothing else in the app answers that. Analytics has the
// charts but no summary; Live Monitor has the moment but not the trend.

const fmtMinutes = (m) =>
  m === null || m === undefined ? "—" : m < 1 ? "<1 min" : `${m} min`;

function relTime(iso) {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins)) return "unknown";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export default function Overview() {
  const navigate = useNavigate();
  const { building } = useBuilding();
  const { dataWithAck, loading, error } = useDashboardData();

  if (loading || !building || !dataWithAck) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading dashboard data…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  const nodes = dataWithAck.nodes || [];
  const violations = dataWithAck.violations || [];
  const summary = dataWithAck.summary || {};
  const outcomes = dataWithAck.analytics?.outcomes || {};
  const coverage = dataWithAck.analytics?.coverage || {};
  const response = summary.response || {};
  const coordinators = summary.coordinators || { total: 0, reporting: 0, list: [] };
  const chronic = summary.chronicTables || [];

  const active = violations.filter((v) => !v.ack);

  // Adaptive thresholds only mean something where a node has learned enough to
  // stop falling back. Counting "enabled" would report intent, not behaviour.
  // Week-on-week alert volume. Null when there is nothing to compare against,
  // so a first week never reads as an improvement on zero.
  const weekDelta =
    Number.isFinite(response.current?.raised) && Number.isFinite(response.previous?.raised)
      && response.previous.raised > 0
      ? response.current.raised - response.previous.raised
      : null;
  const reportingNodeCount = nodes.filter((n) => n.online).length;
  const staleNodes = nodes.filter((n) => !n.online && !n.disabled);

  const coordDown = coordinators.list.filter((c) => !c.reporting);
  const healthy = coordDown.length === 0 && staleNodes.length === 0 && nodes.length > 0;

  return (
    <DashboardLayout activeAlerts={active.length}>
      <style>{`
        @keyframes ovFade { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }

        /* One vertical rhythm for the whole page. Sections used to carry their
           own marginBottom values (16/18/22/24) which read as uneven bands. */
        .ov-page { display: flex; flex-direction: column; gap: 16px; }
        .ov-page > * { animation: ovFade .45s ease both; }
        .ov-page > *:nth-child(3) { animation-delay: .05s; }
        .ov-page > *:nth-child(4) { animation-delay: .10s; }
        .ov-page > *:nth-child(5) { animation-delay: .15s; }

        .ov-card {
          background: ${T.card};
          border: 1px solid ${T.line};
          border-radius: 20px;
          padding: 22px;
          transition: border-color .18s ease;
        }
        .ov-card:hover { border-color: ${T.line2}; }

        /* Explicit column counts. auto-fit was dropping to three-plus-one at
           mid widths, which is what made the row look lopsided. */
        .ov-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
        @media (max-width: 1180px) { .ov-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 620px)  { .ov-metrics { grid-template-columns: minmax(0, 1fr); } }

        /* Values sit on a shared baseline and captions pin to the bottom, so a
           caption that wraps to two lines cannot make its card taller. */
        .ov-metric { display: flex; flex-direction: column; min-height: 138px; }
        .ov-metric-value { margin-top: 10px; }
        .ov-metric-sub { margin-top: auto; padding-top: 8px; }

        /* Two equal columns, same gap as the metric row above. With four equal
           metrics the centre of the gap between the 2nd and 3rd sits at exactly
           50% of the row, and so does the divider here — so the panels below
           line up with the cards above instead of missing by a few pixels.
           A 1.15fr/1fr split put it at ~53.5%, which read as a mistake rather
           than a choice. stretch, not start, so both panels share a height. */
        .ov-split {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
          align-items: stretch;
        }
        /* Collapse point is about readability, not alignment: these panels hold
           rows of text where the metrics hold one number, so they need width
           sooner. A single full-width panel still lines up with the grid above,
           because it matches the row's outer edges. */
        @media (max-width: 980px) { .ov-split { grid-template-columns: minmax(0, 1fr); } }
        .ov-split > .ov-card { display: flex; flex-direction: column; }
        .ov-foot { margin-top: auto; padding-top: 16px; }

        .ov-link { transition: color .15s ease, border-color .15s ease; }
        .ov-link:hover { color: ${T.yellow}; border-color: ${T.line2}; }

        @media (prefers-reduced-motion: reduce) {
          .ov-page > * { animation: none; }
        }
      `}</style>

      <div className="ov-page">
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 8, flexWrap: "wrap", gap: 14 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "1.5px", color: T.yellow, marginBottom: 5 }}>
              ADMIN CONSOLE
            </div>
            <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif", margin: 0 }}>
              System health
            </h1>
            <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
              Last 7 days · {building.name} · for what is happening right now, use Live Monitor
            </p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <BuildingSelector />
            <LiveStatus />
          </div>
        </div>

        {/* One sentence on whether anything needs an admin, before any numbers. */}
        <div className="ov-card" style={{
          display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap",
          background: healthy ? "rgba(61,220,132,.07)" : "rgba(255,176,32,.07)",
          borderColor: healthy ? "rgba(61,220,132,.3)" : "rgba(255,176,32,.32)",
          padding: "20px 24px",
        }}>
          <span style={{ width: 13, height: 13, borderRadius: "50%", flexShrink: 0,
            background: healthy ? T.green : T.amber }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 19, fontWeight: 700, fontFamily: "Space Grotesk", color: healthy ? T.green : T.amber }}>
              {healthy
                ? "All sensors and zone units reporting"
                : coordDown.length > 0
                  ? `${coordDown.length} zone unit${coordDown.length > 1 ? "s" : ""} not reporting`
                  : `${staleNodes.length} table${staleNodes.length > 1 ? "s" : ""} offline`}
            </div>
            <div style={{ fontSize: 13, color: T.inkSoft, marginTop: 5 }}>
              {healthy
                ? `${reportingNodeCount} of ${nodes.length} tables and ${coordinators.reporting} of ${coordinators.total} zone units online.`
                : coordDown.length > 0
                  ? "A zone unit carries every table in its zone. While it is down those tables are not monitored at all."
                  : "These tables have stopped sending readings. Check power and Wi-Fi."}
            </div>
          </div>
        </div>

        {/* Four numbers an admin acts on. None of them duplicate Live Monitor. */}
        <div className="ov-metrics">
          <Metric
            label="Median response"
            value={fmtMinutes(response.current?.medianMinutes)}
            accent={response.current?.medianMinutes === null ? T.inkFaint : T.ink}
            sub={
              response.deltaMinutes === null
                ? "no comparison yet"
                : response.deltaMinutes === 0
                  ? "same as last week"
                  : response.deltaMinutes < 0
                    ? `${Math.abs(response.deltaMinutes)} min faster than last week`
                    : `${response.deltaMinutes} min slower than last week`
            }
            subColor={
              response.deltaMinutes === null || response.deltaMinutes === 0 ? T.inkFaint
                : response.deltaMinutes < 0 ? T.green : T.amber
            }
          />
          <Metric
            label="Still open"
            value={response.outstanding ?? 0}
            accent={(response.outstanding ?? 0) > 0 ? T.red : T.green}
            sub={
              response.handledShare === null
                ? "no alerts raised this week"
                : `${response.handledShare}% of ${response.current?.raised ?? 0} handled`
            }
          />
          <Metric
            label="False alarm rate"
            value={outcomes.falseAlarmRate === null || outcomes.falseAlarmRate === undefined
              ? "—" : `${outcomes.falseAlarmRate}%`}
            accent={outcomes.falseAlarmRate === null || outcomes.falseAlarmRate === undefined
              ? T.inkFaint
              : outcomes.falseAlarmRate > 20 ? T.red
              : outcomes.falseAlarmRate > 10 ? T.amber : T.green}
            sub={outcomes.classified > 0
              ? `${outcomes.classified} alerts classified by staff`
              : "nothing classified yet"}
          />
          {/* This slot used to report how many tables were on a learned
              baseline. With adaptive baselines switched off it read "0 / 2 ·
              all on the fixed threshold" — a quarter of the headline row spent
              describing an internal mechanism that is not running, rather than
              the library.
              The other three metrics all measure how well alerts are HANDLED:
              how fast, how many left open, how many were wrong. What was
              missing was how many there are to handle in the first place. */}
          <Metric
            label="Alerts this week"
            value={String(response.current?.raised ?? 0)}
            accent={T.ink}
            sub={
              response.previous?.raised === undefined
                ? "no comparison yet"
                : weekDelta === null
                  ? `none last week`
                  : weekDelta === 0
                    ? "same as last week"
                    : weekDelta > 0
                      ? `${weekDelta} more than last week`
                      : `${Math.abs(weekDelta)} fewer than last week`
            }
            subColor={
              weekDelta === null || weekDelta === 0 ? T.inkFaint
                : weekDelta > 0 ? T.amber : T.green
            }
          />
        </div>

        <div className="ov-split">
          {/* Repeat offenders — a placement problem, not a noise problem. */}
          <div className="ov-card">
            <SectionTitle>Tables that keep coming back</SectionTitle>
            <p style={{ fontSize: 12.5, color: T.inkFaint, margin: "0 0 16px", lineHeight: 1.5 }}>
              A table alerting repeatedly is usually about where it sits, not who is at it.
              Worth signage or moving furniture rather than another reminder.
            </p>
            {chronic.length === 0 ? (
              <Empty>No table has alerted more than once in the last 7 days.</Empty>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
                {chronic.map((c) => (
                  <div key={c.node || c.table} style={{
                    display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap",
                    background: T.card2, borderRadius: 14, padding: "13px 16px",
                  }}>
                    <span style={{ fontWeight: 700, fontSize: 16, fontFamily: "Space Grotesk", color: T.ink, minWidth: 54 }}>
                      {c.table}
                    </span>
                    <span style={{ fontSize: 13, color: T.inkSoft, flex: 1, minWidth: 130 }}>{c.zone}</span>
                    <span style={{
                      background: T.redDim, color: T.red, fontSize: 12.5, fontWeight: 700,
                      padding: "3px 11px", borderRadius: 9,
                    }}>
                      {c.alerts} alerts
                    </span>
                    <span style={{ fontSize: 12, color: T.inkFaint, minWidth: 96, textAlign: "right" }}>
                      {c.activeDays} of 7 days
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hardware. Zone units first — one down hides a whole zone. */}
          <div className="ov-card">
            <SectionTitle>Hardware</SectionTitle>

            <div style={{ marginTop: 14, marginBottom: 18 }}>
              <Label>Zone units</Label>
              {coordinators.list.length === 0 ? (
                <Empty>No zone units registered.</Empty>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                  {coordinators.list.map((c) => (
                    <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 11, flexWrap: "wrap" }}>
                      <span style={{ width: 9, height: 9, borderRadius: "50%", flexShrink: 0,
                        background: c.reporting ? T.green : T.red }} />
                      <span style={{ fontSize: 13.5, color: T.ink, flex: 1, minWidth: 110 }}>
                        {c.zone || c.id}
                      </span>
                      <span style={{ fontSize: 12, color: T.inkFaint }}>
                        {c.tables} {c.tables === 1 ? "table" : "tables"} · {relTime(c.lastSeen)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ marginBottom: 18 }}>
              <Label>Tables</Label>
              <div style={{ display: "flex", alignItems: "baseline", gap: 9 }}>
                <span style={{ fontSize: 26, fontWeight: 700, fontFamily: "Space Grotesk",
                  color: staleNodes.length ? T.amber : T.green }}>
                  {reportingNodeCount}/{nodes.length}
                </span>
                <span style={{ fontSize: 13, color: T.inkSoft }}>reporting</span>
              </div>
              {staleNodes.length > 0 && (
                <div style={{ fontSize: 12.5, color: T.inkFaint, marginTop: 6 }}>
                  Offline: {staleNodes.map((n) => n.table).join(", ")}
                </div>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
              <Label>Detection coverage</Label>
              <div style={{ fontSize: 13, color: T.inkSoft, lineHeight: 1.6 }}>
                {coverage.recorded > 0 ? (
                  <>
                    {coverage.sensorDetected} sensor-detected, {coverage.staffLogged} staff-logged
                    {coverage.noSensor > 0 && (
                      <div style={{ color: T.amber, marginTop: 5 }}>
                        {coverage.noSensor} logged where no sensor covers — a gap in placement.
                      </div>
                    )}
                  </>
                ) : (
                  <span style={{ color: T.inkFaint }}>Nothing recorded in the last 30 days.</span>
                )}
              </div>
              <button
                className="ov-link ov-foot"
                onClick={() => navigate("/analytics")}
                style={{
                  width: "100%", padding: 11, borderRadius: 12,
                  background: "transparent", color: T.inkSoft, border: `1px solid ${T.line}`,
                  fontSize: 13, fontWeight: 600, cursor: "pointer",
                }}
              >
                Full analytics →
              </button>
            </div>
          </div>
        </div>

        {outcomes.unclassified > 0 && (
          <div className="ov-card" style={{
            padding: "18px 22px", display: "flex",
            alignItems: "center", gap: 14, flexWrap: "wrap",
          }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: T.ink }}>
                {outcomes.unclassified} handled alert{outcomes.unclassified > 1 ? "s" : ""} with no outcome recorded
              </div>
              <div style={{ fontSize: 12.5, color: T.inkFaint, marginTop: 4 }}>
                The false alarm rate above is measured only from classified alerts, so these are not counted either way.
              </div>
            </div>
            <button
              className="ov-link"
              onClick={() => navigate("/alerts")}
              style={{
                padding: "11px 18px", borderRadius: 12, background: "transparent",
                color: T.yellow, border: `1px solid ${T.line}`,
                fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0,
              }}
            >
              Review alerts →
            </button>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function Metric({ label, value, sub, subColor, accent }) {
  return (
    <div className="ov-card ov-metric" style={{ padding: 20 }}>
      <div style={{ fontSize: 13, color: T.inkSoft, fontWeight: 500 }}>{label}</div>
      <div className="ov-metric-value" style={{
        fontSize: 30, fontWeight: 700, color: accent,
        fontFamily: "Space Grotesk", lineHeight: 1.1,
      }}>{value}</div>
      <div className="ov-metric-sub" style={{
        fontSize: 12, color: subColor || T.inkFaint, lineHeight: 1.45,
      }}>{sub}</div>
    </div>
  );
}

function Label({ children }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, color: T.inkFaint,
      letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 10,
    }}>{children}</div>
  );
}

function Empty({ children }) {
  return <div style={{ fontSize: 13, color: T.inkFaint, lineHeight: 1.55 }}>{children}</div>;
}
