import { useEffect, useMemo, useState } from "react";
import DashboardLayout, { SectionTitle, LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import { useBuilding } from "../context/BuildingContext";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { T } from "../theme/tokens";
import { api } from "../lib/api";
import {
  filterViolations, exportViolationsCSV, exportViolationsPDF, exportDevicesCSV,
} from "../lib/reports";

// Reports.
//
// Export used to be a dropdown on the Analytics page, which meant producing a
// report required going to the charts and taking whatever period they happened
// to show. Reporting is its own task with its own questions — which period,
// which building, resolved or outstanding — so it gets its own page and its own
// filters, and shows what the export will contain before it is generated.

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export default function Reports() {
  const { building } = useBuilding();
  const { dataWithAck, loading } = useDashboardData();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState("all");
  const [devices, setDevices] = useState([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.listDevices().then(({ devices: d }) => setDevices(d)).catch(() => {});
  }, []);

  const violations = useMemo(() => dataWithAck?.violations || [], [dataWithAck]);
  const selected = useMemo(
    () => filterViolations(violations, { from, to, status }),
    [violations, from, to, status]
  );

  const say = (text) => {
    setMessage(text);
    window.setTimeout(() => setMessage(""), 4000);
  };

  if (loading || !building || !dataWithAck) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading…</div>
      </DashboardLayout>
    );
  }

  const threshold = dataWithAck.settings?.threshold;
  const sensitivity = dataWithAck.settings?.sensitivity;
  const topTables = dataWithAck.analytics?.byTable || [];
  const buildingDevices = devices.filter((d) => d.building_id === building.id);

  const active = selected.filter((v) => !v.ack).length;
  const resolved = selected.length - active;
  const avg = selected.length
    ? (selected.reduce((s, v) => s + Number(v.dba || 0), 0) / selected.length).toFixed(1)
    : "—";

  const input = {
    background: T.card2, border: `1px solid ${T.line2}`, borderRadius: 10,
    padding: "9px 12px", color: T.ink, fontSize: 13, outline: "none",
    colorScheme: "dark",
  };
  const btn = (primary, disabled) => ({
    padding: "11px 20px", borderRadius: 12, fontSize: 13, fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.45 : 1,
    background: primary ? T.yellow : "transparent",
    color: primary ? T.bg : T.ink,
    border: `1px solid ${primary ? T.yellow : T.line2}`,
  });

  const preset = (label, days) => (
    <button key={label} onClick={() => { setFrom(daysAgo(days)); setTo(today()); }}
      style={{ ...btn(false), padding: "7px 13px", fontSize: 12, fontWeight: 600 }}>
      {label}
    </button>
  );

  return (
    <DashboardLayout>
      <style>{`
        .rp-page { display: flex; flex-direction: column; gap: 16px; }
        .rp-card { background: ${T.card}; border: 1px solid ${T.line}; border-radius: 20px; padding: 22px; }
        .rp-metrics { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 14px; }
        @media (max-width: 820px) { .rp-metrics { grid-template-columns: repeat(2, minmax(0,1fr)); } }
        .rp-actions { display: flex; gap: 12px; flex-wrap: wrap; }
      `}</style>

      <div className="rp-page">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 14 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "1.5px", color: T.yellow, marginBottom: 5 }}>
              ADMIN CONSOLE
            </div>
            <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink,
                         fontFamily: "Space Grotesk, sans-serif", margin: 0 }}>Reports</h1>
            <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
              Export the noise record for a period. Everything below reflects the filters.
            </p>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <BuildingSelector />
            <LiveStatus />
          </div>
        </div>

        <div className="rp-card">
          <SectionTitle>Period</SectionTitle>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ fontSize: 13, color: T.inkSoft }}>From</label>
            <input type="date" style={input} value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            <label style={{ fontSize: 13, color: T.inkSoft }}>To</label>
            <input type="date" style={input} value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} />
            <select style={input} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">All alerts</option>
              <option value="active">Outstanding only</option>
              <option value="resolved">Resolved only</option>
            </select>
            <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
              {preset("7 days", 7)}{preset("30 days", 30)}{preset("90 days", 90)}
            </div>
          </div>
        </div>

        <div className="rp-metrics">
          <Metric label="Alerts in period" value={selected.length} accent={T.ink} />
          <Metric label="Outstanding" value={active} accent={active > 0 ? T.red : T.green} />
          <Metric label="Resolved" value={resolved} accent={T.green} />
          <Metric label="Average level" value={avg === "—" ? "—" : `${avg} dBA`} accent={T.yellow} />
        </div>

        <div className="rp-card">
          <SectionTitle>Noise alert report</SectionTitle>
          <p style={{ fontSize: 13, color: T.inkSoft, margin: "0 0 16px", lineHeight: 1.55, maxWidth: "64ch" }}>
            Every alert in the period with its level, duration, who handled it and what
            they did. The PDF adds a summary and the tables with the most alerts.
          </p>
          <div className="rp-actions">
            <button style={btn(true, selected.length === 0)} disabled={selected.length === 0}
              onClick={() => {
                const n = exportViolationsPDF(selected, {
                  building, threshold, sensitivity, topTables,
                  range: `${from} to ${to}`,
                });
                say(`PDF generated with ${n} alert(s).`);
              }}>
              Generate PDF report
            </button>
            <button style={btn(false, selected.length === 0)} disabled={selected.length === 0}
              onClick={() => {
                const n = exportViolationsCSV(selected, building);
                say(`CSV exported with ${n} row(s).`);
              }}>
              Export CSV
            </button>
          </div>
          {selected.length === 0 && (
            <p style={{ fontSize: 13, color: T.inkFaint, marginTop: 14 }}>
              No alerts in this period, so there is nothing to export. Widen the dates
              or change the status filter.
            </p>
          )}
        </div>

        <div className="rp-card">
          <SectionTitle>Device inventory</SectionTitle>
          <p style={{ fontSize: 13, color: T.inkSoft, margin: "0 0 16px", lineHeight: 1.55, maxWidth: "64ch" }}>
            What is installed in {building.name}, where each unit sits, who registered it
            and how many readings it has produced. Not affected by the period filter.
          </p>
          <div className="rp-actions">
            <button style={btn(false, buildingDevices.length === 0)} disabled={buildingDevices.length === 0}
              onClick={() => {
                const n = exportDevicesCSV(buildingDevices, building);
                say(`Device inventory exported: ${n} device(s).`);
              }}>
              Export device inventory (CSV)
            </button>
            <span style={{ alignSelf: "center", fontSize: 13, color: T.inkFaint }}>
              {buildingDevices.length} device(s) registered
            </span>
          </div>
        </div>

        {message && (
          <div style={{ background: "rgba(61,220,132,.10)", border: "1px solid rgba(61,220,132,.32)",
                        borderRadius: 14, padding: "13px 18px", color: T.green, fontSize: 13 }}>
            {message}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function Metric({ label, value, accent }) {
  return (
    <div style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: 18, padding: 18 }}>
      <div style={{ fontSize: 13, color: T.inkSoft, fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 27, fontWeight: 700, color: accent,
                    fontFamily: "Space Grotesk", marginTop: 8, lineHeight: 1.1 }}>{value}</div>
    </div>
  );
}
