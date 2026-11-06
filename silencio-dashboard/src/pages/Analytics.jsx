import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from "recharts";
import { useState, useEffect } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import DashboardLayout, { SectionTitle, LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import RoomAdaptation from "../components/RoomAdaptation";
import { useBuilding } from "../context/BuildingContext";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { api } from "../lib/api";
import { T } from "../theme/tokens";

export default function Analytics() {
  const { building, buildings } = useBuilding();
  const { dataWithAck, loading, error } = useDashboardData();
  const [menuOpen, setMenuOpen] = useState(false);
  const [buildingSummary, setBuildingSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const loadSummary = async () => {
      if (!buildings?.length) return;
      try {
        const response = await api.getDashboardSummaries();
        if (!alive) return;
        // Buildings with no readings yet report null levels; ranking them
        // against real numbers would crown an empty building the quietest.
        const summaries = (response.summaries || []).filter(
          (s) => Number.isFinite(s.maxDba) && Number.isFinite(s.avgDba)
        );
        if (summaries.length === 0) {
          setBuildingSummary(null);
          setSummaryLoading(false);
          return;
        }

        const loudest = summaries.reduce((best, current) =>
          current.maxDba > best.maxDba ? current : best,
          summaries[0]
        );
        const quietest = summaries.reduce((best, current) =>
          current.avgDba < best.avgDba ? current : best,
          summaries[0]
        );

        setBuildingSummary({ loudest, quietest });
        setSummaryLoading(false);
      } catch {
        if (!alive) return;
        setBuildingSummary(null);
        setSummaryLoading(false);
      }
    };

    loadSummary();

    return () => {
      alive = false;
    };
  }, [buildings]);

  if (loading || !building || !dataWithAck) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading analytics…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  // Pull this building's analytics data
  const hourData = dataWithAck.analytics?.byHour || [];
  const dayData = dataWithAck.analytics?.byDay || [];
  const tableData = dataWithAck.analytics?.byTable || [];
  const threshold = dataWithAck.settings?.threshold ?? 43;
  const sensitivity = dataWithAck.settings?.sensitivity ?? 600;
  const chartAlertCutoff = Math.max(4, Math.round(threshold / 10));

  // Filter violations to this building
  const buildingViolations = dataWithAck.violations || [];

  const exportCSV = () => {
    const esc = (val) => {
      const s = String(val ?? "");
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [
      ["Date/Time", "Node", "Table", "Building", "Zone", "Peak dBA", "Duration (s)", "Status", "Handled by", "Action note"],
    ];
    buildingViolations.forEach((v) =>
      rows.push([
        v.at ? new Date(v.at).toLocaleString("en-PH") : "",
        v.node,
        v.table,
        v.building,
        v.zone,
        v.dba,
        v.dur,
        v.ack ? "Resolved" : "Active",
        v.handledBy || "—",
        v.note || "—",
      ])
    );
    const csv = "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `silencio_alerts_${building.id}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setMenuOpen(false);
  };

  const exportPDF = () => {
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const now = new Date();
    const dateStr = now.toLocaleString("en-PH", {
      year: "numeric", month: "long", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });

    const activeCount = buildingViolations.filter((v) => !v.ack).length;
    const resolvedCount = buildingViolations.filter((v) => v.ack).length;
    const totalDba = buildingViolations.reduce((s, v) => s + v.dba, 0);
    const avgDba = buildingViolations.length > 0 ? (totalDba / buildingViolations.length).toFixed(1) : "—";

    doc.setFillColor(255, 212, 0);
    doc.rect(0, 0, pageWidth, 32, "F");

    doc.setTextColor(15, 20, 24);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(21);
    doc.text("Silencio Noise Alert Report", pageWidth / 2, 16, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.text(building.name, pageWidth / 2, 24, { align: "center" });
    doc.setFontSize(9);
    doc.setTextColor(80, 80, 80);
    doc.text(`Generated: ${dateStr}`, pageWidth / 2, 30, { align: "center" });

    doc.setTextColor(15, 20, 24);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text("Summary", 14, 44);

    doc.setDrawColor(220, 220, 220);
    doc.setFillColor(248, 248, 248);
    doc.roundedRect(14, 49, 182, 20, 3, 3, "FD");

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    doc.setTextColor(60, 60, 60);
    doc.text(`Total alerts: ${buildingViolations.length}`, 20, 57);
    doc.text(`Active: ${activeCount}   Resolved: ${resolvedCount}`, 20, 63);
    doc.text(`Average dBA: ${avgDba}`, 20, 69);
    const handled = buildingViolations.filter((v) => v.ack && v.handledBy).length;
    doc.text(`Threshold: ${threshold} dBA   Sensitivity: ${sensitivity} ms`, 20, 75);
    doc.text(`Handled with recorded action: ${handled} of ${resolvedCount}`, 118, 63);

    autoTable(doc, {
      startY: 82,
      head: [["Date/Time", "Node", "Table", "Zone", "dBA", "Dur.", "Status", "Handled by", "Action taken"]],
      body: buildingViolations.map((v) => [
        v.at ? new Date(v.at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "",
        v.node,
        v.table,
        v.zone,
        `${v.dba}`,
        `${v.dur}s`,
        v.ack ? "Resolved" : "Active",
        v.handledBy || "—",
        v.note || "—",
      ]),
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 9,
        cellPadding: 3,
        lineColor: [215, 215, 215],
        lineWidth: 0.25,
      },
      headStyles: {
        fillColor: [255, 212, 0],
        textColor: [15, 20, 24],
        fontStyle: "bold",
        halign: "center",
        valign: "middle",
      },
      bodyStyles: {
        fillColor: [255, 255, 255],
      },
      alternateRowStyles: {
        fillColor: [247, 247, 249],
      },
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 6) {
          if (data.cell.raw === "Active") {
            data.cell.styles.textColor = [255, 77, 79];
            data.cell.styles.fontStyle = "bold";
          } else if (data.cell.raw === "Resolved") {
            data.cell.styles.textColor = [40, 167, 69];
            data.cell.styles.fontStyle = "bold";
          }
        }
      },
    });

    const finalY = doc.lastAutoTable.finalY + 8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(15, 20, 24);
    doc.text("Top Offending Tables", 14, finalY);

    autoTable(doc, {
      startY: finalY + 4,
      head: [["Rank", "Table", "Alerts"]],
      body: tableData.map((t, i) => [`${i + 1}`, t.t, `${t.v}`]),
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 9,
        cellPadding: 3,
        lineColor: [215, 215, 215],
        lineWidth: 0.25,
      },
      headStyles: {
        fillColor: [255, 212, 0],
        textColor: [15, 20, 24],
        fontStyle: "bold",
        halign: "center",
      },
      alternateRowStyles: {
        fillColor: [247, 247, 249],
      },
      columnStyles: {
        0: { cellWidth: 20 },
        1: { cellWidth: 40 },
        2: { cellWidth: 40 },
      },
    });

    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(150, 150, 150);
      doc.text(
        `Silencio Library Noise Monitoring System  |  Page ${i} of ${pageCount}`,
        pageWidth / 2,
        pageHeight - 8,
        { align: "center" }
      );
    }

    doc.save(`silencio_alerts_${building.id}_${now.toISOString().slice(0, 10)}.pdf`);
    setMenuOpen(false);
  };

  // Safe max for the top-tables bar chart (avoid divide-by-zero)
  const maxTable = tableData.length > 0 ? tableData[0].v : 1;
  const recentTrend = dataWithAck.analytics.liveTrend || [];
  const trendLabels = ["Oldest", "Recent", "Newest"];
  const trendValues = recentTrend
    .slice(-3)
    .map((item, index) => ({
      label: trendLabels[index],
      value: Number.isFinite(item?.dba) ? item.dba.toFixed(1) : "—",
    }));

  // Null until three real readings exist — the backend no longer pads the
  // window with the threshold, so there is nothing to show before that.
  const twa = dataWithAck.analytics.timeWeightedAverage;
  const hasTwa = Number.isFinite(twa);
  const twaOver = hasTwa && twa >= threshold;

  const outcomes = dataWithAck.analytics.outcomes || { breakdown: [], classified: 0, falseAlarmRate: null, unclassified: 0 };
  const outcomeMax = Math.max(1, ...outcomes.breakdown.map((o) => o.value));

  const coverage = dataWithAck.analytics.coverage || {
    sensorDetected: 0, staffLogged: 0, noSensor: 0, recorded: 0,
    detectionShare: null, unmonitoredShare: null, bySource: [], serious: 0,
  };

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes growBar { from { width: 0; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes menuDrop {
          from { opacity: 0; transform: translateY(-4px); }
          to { opacity: 1; transform: none; }
        }

        .an-page { animation: fadeOnly .5s ease both; position: relative; }
        .an-stagger > * { animation: fadeOnly .5s ease both; }
        .an-stagger > *:nth-child(1) { animation-delay: .04s; }
        .an-stagger > *:nth-child(2) { animation-delay: .14s; }
        .an-stagger > *:nth-child(3) { animation-delay: .24s; }

        .an-card {
          transition: transform .18s ease, border-color .18s ease, box-shadow .2s ease;
        }
        .an-card:hover {
          transform: translateY(-1px);
          border-color: rgba(255, 212, 0, 0.18);
          box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
        }

        .an-export {
          transition: transform .15s ease, box-shadow .2s ease;
        }
        .an-export:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }

        .an-menu {
          animation: menuDrop .15s ease both;
        }
        .an-menu-item {
          transition: background .15s ease;
        }
        .an-menu-item:hover {
          background: ${T.bg2};
        }

        .an-bar-fill {
          animation: growBar .8s cubic-bezier(.2,.7,.3,1) both;
          transition: width .4s ease;
        }
        .an-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .an-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .an-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .an-content { position: relative; z-index: 1; }
      `}</style>

      <div className="an-wave-wrap">
        <svg className="an-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="an-page an-content" key={building.id}>
        <CustomTopBar buildingName={building.name} />

        {buildingSummary && !summaryLoading && (
          <div className="an-card" style={{ marginBottom: 20, padding: 22, borderRadius: 20, background: T.card, border: `1px solid ${T.line}` }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16, justifyContent: "space-between" }}>
              <div style={{ minWidth: 220, flex: 1, background: T.bg2, borderRadius: 18, padding: 18 }}>
                <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 8 }}>Loudest building</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: T.red }}>{buildingSummary.loudest.name}</div>
                <div style={{ marginTop: 6, fontSize: 13, color: T.inkFaint }}>{buildingSummary.loudest.maxDba.toFixed(1)} dBA maximum</div>
              </div>
              <div style={{ minWidth: 220, flex: 1, background: T.bg2, borderRadius: 18, padding: 18 }}>
                <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 8 }}>Quietest building</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: T.green }}>{buildingSummary.quietest.name}</div>
                <div style={{ marginTop: 6, fontSize: 13, color: T.inkFaint }}>{buildingSummary.quietest.avgDba.toFixed(1)} dBA average</div>
              </div>
            </div>
          </div>
        )}

        <div className="an-stagger" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Sensor readings by hour</SectionTitle>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hourData} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                  <XAxis dataKey="h" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 10, border: `1px solid ${T.line2}`, background: T.card2, fontSize: 12, color: T.ink }}
                    cursor={{ fill: "#ffffff08" }}
                  />
                  <Bar dataKey="v" radius={[6, 6, 0, 0]} animationDuration={900}>
                    {hourData.map((e, i) => <Cell key={i} fill={e.v >= chartAlertCutoff ? T.red : T.yellow} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Sensor readings by day</SectionTitle>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dayData} margin={{ top: 5, right: 6, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={T.line} vertical={false} />
                  <XAxis dataKey="d" tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: T.inkFaint }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 10, border: `1px solid ${T.line2}`, background: T.card2, fontSize: 12, color: T.ink }}
                    cursor={{ fill: "#ffffff08" }}
                  />
                  <Bar dataKey="v" radius={[6, 6, 0, 0]} fill={T.yellowDeep} animationDuration={900} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <RoomAdaptation
          nodes={(dataWithAck.nodes || []).filter((n) => n.building === building.id)}
          baseThreshold={threshold}
        />

        {/* Sensor-detected vs staff-logged, kept separate on purpose — the gap
            between them is where the hardware isn't. */}
        <div className="an-card" style={{
          background: T.card, borderRadius: 20, padding: 22,
          border: `1px solid ${T.line}`, marginBottom: 16,
        }}>
          <SectionTitle right={
            <span style={{ fontSize: 12, color: T.inkFaint }}>last 30 days</span>
          }>Detection coverage</SectionTitle>

          {coverage.recorded === 0 ? (
            <div style={{ fontSize: 13, color: T.inkFaint, padding: "6px 0 4px" }}>
              No incidents recorded yet, from sensors or staff.
            </div>
          ) : (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 26, marginBottom: 18 }}>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>Caught by sensors</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: T.green }}>{coverage.sensorDetected}</div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>Logged by staff</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: T.yellow }}>{coverage.staffLogged}</div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>Detection rate</div>
                  <div style={{
                    fontSize: 28, fontWeight: 800,
                    color: coverage.detectionShare === null ? T.inkFaint
                      : coverage.detectionShare >= 80 ? T.green
                      : coverage.detectionShare >= 50 ? T.amber : T.red,
                  }}>
                    {coverage.detectionShare === null ? "—" : `${coverage.detectionShare}%`}
                  </div>
                </div>
              </div>

              {/* One bar, split by who found it. */}
              <div style={{ display: "flex", height: 10, borderRadius: 10, overflow: "hidden", background: T.bg2 }}>
                <div style={{
                  width: `${(coverage.sensorDetected / coverage.recorded) * 100}%`,
                  background: T.green, transition: "width .5s ease",
                }} title={`${coverage.sensorDetected} caught by sensors`} />
                <div style={{
                  width: `${(coverage.staffLogged / coverage.recorded) * 100}%`,
                  background: T.yellow, transition: "width .5s ease",
                }} title={`${coverage.staffLogged} logged by staff`} />
              </div>
              <div style={{ display: "flex", gap: 18, marginTop: 10, flexWrap: "wrap" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: T.inkSoft }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: T.green }} /> Sensors
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: T.inkSoft }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: T.yellow }} /> Staff
                </span>
              </div>

              {coverage.noSensor > 0 && (
                <div style={{
                  marginTop: 18, padding: "13px 16px", borderRadius: 13,
                  background: "rgba(255,176,32,.08)", border: "1px solid rgba(255,176,32,.28)",
                  fontSize: 13, color: T.ink, lineHeight: 1.55,
                }}>
                  <strong style={{ color: T.amber }}>{coverage.unmonitoredShare}% of recorded incidents</strong>
                  {" "}happened where no sensor covers — {coverage.noSensor} of {coverage.recorded}.
                  <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 5 }}>
                    These are places worth deploying a unit next.
                  </div>
                </div>
              )}

              {coverage.staffLogged > 0 && (
                <div style={{ marginTop: 18 }}>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 9 }}>How staff found out</div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {coverage.bySource.filter((s) => s.value > 0).map((s) => (
                      <div key={s.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                        <span style={{ color: T.ink }}>{s.label}</span>
                        <span style={{ color: T.inkSoft, fontWeight: 700 }}>{s.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 16, lineHeight: 1.5 }}>
                Counted separately, not summed — a staff-logged incident has no false-alarm
                signal, so merging it would distort the precision figure below.
              </div>
            </>
          )}
        </div>

        <div className="an-card" style={{
          background: T.card, borderRadius: 20, padding: 22,
          border: `1px solid ${T.line}`, marginBottom: 16,
        }}>
          <SectionTitle right={
            <span style={{ fontSize: 12, color: T.inkFaint }}>last 30 days · sensor alerts only</span>
          }>What resolved the alerts</SectionTitle>

          {outcomes.classified === 0 ? (
            <div style={{ fontSize: 13, color: T.inkFaint, padding: "6px 0 4px" }}>
              No alerts have been resolved yet. Outcomes appear here once staff mark alerts handled.
            </div>
          ) : (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 26, marginBottom: 20 }}>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>Alerts resolved</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: T.ink }}>{outcomes.classified}</div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>False alarm rate</div>
                  <div style={{
                    fontSize: 28, fontWeight: 800,
                    color: outcomes.falseAlarmRate === null ? T.inkFaint
                      : outcomes.falseAlarmRate >= 25 ? T.red
                      : outcomes.falseAlarmRate >= 10 ? T.amber : T.green,
                  }}>
                    {outcomes.falseAlarmRate === null ? "—" : `${outcomes.falseAlarmRate}%`}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: T.inkSoft, marginBottom: 6 }}>Genuine noise</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: T.ink }}>
                    {outcomes.classified - outcomes.falseAlarms}
                  </div>
                </div>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                {outcomes.breakdown.map((o) => (
                  <div key={o.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                      <span style={{ color: o.value ? T.ink : T.inkFaint }}>
                        {o.label}
                        {o.falseAlarm && (
                          <span style={{ color: T.inkFaint, fontSize: 11 }}> · counts as false alarm</span>
                        )}
                      </span>
                      <span style={{ color: T.inkSoft, fontWeight: 700 }}>{o.value}</span>
                    </div>
                    <div style={{ height: 7, borderRadius: 7, background: T.bg2, overflow: "hidden" }}>
                      <div style={{
                        width: `${(o.value / outcomeMax) * 100}%`, height: "100%", borderRadius: 7,
                        background: o.falseAlarm ? T.amber : T.green,
                        transition: "width .5s ease",
                      }} />
                    </div>
                  </div>
                ))}
              </div>

              {outcomes.unclassified > 0 && (
                <div style={{ fontSize: 12, color: T.inkFaint, marginTop: 16 }}>
                  {outcomes.unclassified} alert{outcomes.unclassified === 1 ? "" : "s"} resolved before
                  outcome tracking — not counted above.
                </div>
              )}
            </>
          )}
        </div>

        <div className="an-stagger" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle>Escalation & TWA</SectionTitle>
            <div style={{ display: "grid", gap: 12, marginTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, color: T.inkSoft, marginBottom: 6 }}>Time-weighted average</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: twaOver ? T.red : T.ink }}>
                    {hasTwa ? `${twa.toFixed(1)} dBA` : "—"}
                  </div>
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 12, background: twaOver ? "rgba(255,77,79,.12)" : "rgba(255,212,0,.12)", color: twaOver ? T.red : T.yellow }}>
                  {!hasTwa ? "No data" : twaOver ? "Above" : "Stable"}
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                {trendValues.map((item, index) => (
                  <div key={index} style={{ borderRadius: 14, background: T.bg2, padding: 12, textAlign: "center" }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: T.ink }}>{item.value} dBA</div>
                    <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 4 }}>{item.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="an-stagger">
          <div className="an-card" style={{
            background: T.card, borderRadius: 20, padding: 22,
            border: `1px solid ${T.line}`
          }}>
            <SectionTitle right={
              <div style={{ position: "relative" }}>
                <button className="an-export" onClick={() => setMenuOpen(!menuOpen)} style={{
                  padding: "8px 14px", borderRadius: 11, background: T.yellow, color: T.bg,
                  fontSize: 12, fontWeight: 700, border: "none", cursor: "pointer",
                  display: "flex", alignItems: "center", gap: 6,
                }}>
                  Export
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>

                {menuOpen && (
                  <>
                    {/* click outside to close */}
                    <div
                      onClick={() => setMenuOpen(false)}
                      style={{ position: "fixed", inset: 0, zIndex: 10 }}
                    />
                    <div className="an-menu" style={{
                      position: "absolute", top: "calc(100% + 6px)", right: 0,
                      background: T.card, border: `1px solid ${T.line}`,
                      borderRadius: 11, padding: 6, minWidth: 160, zIndex: 20,
                      boxShadow: "0 8px 24px rgba(0,0,0,0.3)",
                    }}>
                      <button className="an-menu-item" onClick={exportCSV} style={{
                        width: "100%", padding: "9px 12px", borderRadius: 8,
                        background: "none", border: "none", color: T.ink,
                        fontSize: 13, textAlign: "left", cursor: "pointer",
                        display: "flex", alignItems: "center", gap: 9,
                      }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                        </svg>
                        Export as CSV
                      </button>
                      <button className="an-menu-item" onClick={exportPDF} style={{
                        width: "100%", padding: "9px 12px", borderRadius: 8,
                        background: "none", border: "none", color: T.ink,
                        fontSize: 13, textAlign: "left", cursor: "pointer",
                        display: "flex", alignItems: "center", gap: 9,
                      }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                          <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          <text x="7" y="18" fontSize="6" fontWeight="bold" fill="currentColor" stroke="none">PDF</text>
                        </svg>
                        Export as PDF
                      </button>
                    </div>
                  </>
                )}
              </div>
            }>Sensor readings by table</SectionTitle>
            {tableData.length === 0 ? (
              <div style={{ color: T.inkFaint, fontSize: 13, padding: 20, textAlign: "center" }}>
                No data available for {building.name}
              </div>
            ) : (
              tableData.map((t, i) => (
                <div key={t.t} style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                    <span style={{ fontWeight: 600 }}>{i + 1}. {t.t}</span>
                    <span style={{ color: T.inkSoft }}>{t.v} readings</span>
                  </div>
                  <div style={{ height: 9, background: "#232328", borderRadius: 9, overflow: "hidden" }}>
                    <div className="an-bar-fill" style={{
                      width: (t.v / maxTable) * 100 + "%", height: "100%",
                      background: i === 0 ? T.red : T.yellowDeep, borderRadius: 9,
                      animationDelay: `${0.3 + i * 0.08}s`,
                    }} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar({ buildingName }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Analytics</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Alert trends · {buildingName}</p>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <BuildingSelector />
        <LiveStatus />
      </div>
    </div>
  );
}