// Report generation, shared by Analytics and the Reports page.
//
// This lived inside Analytics.jsx as two closures over that component's local
// state, so the only way to produce a report was to visit the charts page and
// use a dropdown. Reports are their own task — an admin wants a filtered export
// for a date range, not whatever happens to be on a chart — so the logic moved
// here and both pages call it.

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const YELLOW = [255, 212, 0];
const INK = [15, 20, 24];

function esc(val) {
  const s = String(val ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Alerts within an inclusive date range. Both bounds optional.
export function filterViolations(violations, { from, to, status } = {}) {
  return (violations || []).filter((v) => {
    if (status === "active" && v.ack) return false;
    if (status === "resolved" && !v.ack) return false;
    if (!v.at) return !from && !to;
    const t = new Date(v.at).getTime();
    if (from && t < new Date(`${from}T00:00:00`).getTime()) return false;
    if (to && t > new Date(`${to}T23:59:59`).getTime()) return false;
    return true;
  });
}

export function exportViolationsCSV(violations, building) {
  const rows = [
    ["Date/Time", "Node", "Table", "Building", "Zone", "Peak dBA", "Duration (s)",
     "Status", "Handled by", "Action note"],
  ];
  for (const v of violations) {
    rows.push([
      v.at ? new Date(v.at).toLocaleString("en-PH") : "",
      v.node, v.table, v.building, v.zone, v.dba, v.dur,
      v.ack ? "Resolved" : "Active",
      v.handledBy || "—",
      v.note || "—",
    ]);
  }
  // The BOM makes Excel read this as UTF-8; without it the dBA and dash
  // characters come out as mojibake.
  const csv = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `silencio_alerts_${building?.id || "all"}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  return rows.length - 1;
}

export function exportViolationsPDF(violations, {
  building,
  threshold,
  sensitivity,
  topTables = [],
  range = null,
  title = "Noise Alert Report",
} = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const now = new Date();
  const dateStr = now.toLocaleString("en-PH", {
    year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit",
  });

  const active = violations.filter((v) => !v.ack).length;
  const resolved = violations.filter((v) => v.ack).length;
  const handled = violations.filter((v) => v.ack && v.handledBy).length;
  const avgDba = violations.length
    ? (violations.reduce((s, v) => s + Number(v.dba || 0), 0) / violations.length).toFixed(1)
    : "—";

  doc.setFillColor(...YELLOW);
  doc.rect(0, 0, pageWidth, 32, "F");
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(21);
  doc.text(`Silencio ${title}`, pageWidth / 2, 16, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(building?.name || "All buildings", pageWidth / 2, 24, { align: "center" });
  doc.setFontSize(9);
  doc.setTextColor(80, 80, 80);
  doc.text(`Generated: ${dateStr}`, pageWidth / 2, 30, { align: "center" });

  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("Summary", 14, 44);

  doc.setDrawColor(220, 220, 220);
  doc.setFillColor(248, 248, 248);
  doc.roundedRect(14, 49, 182, range ? 26 : 20, 3, 3, "FD");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Total alerts: ${violations.length}`, 20, 57);
  doc.text(`Active: ${active}   Resolved: ${resolved}`, 20, 63);
  doc.text(`Average dBA: ${avgDba}`, 20, 69);
  doc.text(`Handled with recorded action: ${handled} of ${resolved}`, 118, 63);
  if (threshold !== undefined) {
    doc.text(`Threshold: ${threshold} dBA${sensitivity !== undefined ? `   Sensitivity: ${sensitivity} ms` : ""}`, 118, 57);
  }
  if (range) doc.text(`Period: ${range}`, 20, 75);

  autoTable(doc, {
    startY: range ? 88 : 82,
    head: [["Date/Time", "Node", "Table", "Zone", "dBA", "Dur.", "Status", "Handled by", "Action taken"]],
    body: violations.map((v) => [
      v.at ? new Date(v.at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "",
      v.node, v.table, v.zone, `${v.dba}`, `${v.dur}s`,
      v.ack ? "Resolved" : "Active",
      v.handledBy || "—",
      v.note || "—",
    ]),
    theme: "grid",
    styles: { font: "helvetica", fontSize: 9, cellPadding: 3, lineColor: [215, 215, 215], lineWidth: 0.25 },
    headStyles: { fillColor: YELLOW, textColor: INK, fontStyle: "bold", halign: "center", valign: "middle" },
    bodyStyles: { fillColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [247, 247, 249] },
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

  if (topTables.length) {
    const finalY = doc.lastAutoTable.finalY + 8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(...INK);
    doc.text("Tables With The Most Alerts", 14, finalY);
    autoTable(doc, {
      startY: finalY + 4,
      head: [["Rank", "Table", "Alerts"]],
      body: topTables.map((t, i) => [`${i + 1}`, t.t, `${t.v}`]),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 9, cellPadding: 3, lineColor: [215, 215, 215], lineWidth: 0.25 },
      headStyles: { fillColor: YELLOW, textColor: INK, fontStyle: "bold", halign: "center" },
      alternateRowStyles: { fillColor: [247, 247, 249] },
      columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 40 }, 2: { cellWidth: 40 } },
    });
  }

  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(
      `Silencio Library Noise Monitoring System  |  Page ${i} of ${pages}`,
      pageWidth / 2, pageHeight - 8, { align: "center" }
    );
  }

  doc.save(`silencio_alerts_${building?.id || "all"}_${now.toISOString().slice(0, 10)}.pdf`);
  return violations.length;
}

// Devices, for an inventory report. Answers "what is installed, where, and who
// put it there" — which the alert report cannot.
export function exportDevicesCSV(devices, building) {
  const rows = [["Node ID", "Table", "Building", "Floor", "Zone", "Status",
                 "Readings", "Registered by", "Registered on", "Notes"]];
  for (const d of devices) {
    rows.push([
      d.node_id, d.table_name, d.building_id, d.floor_name || "—", d.zone,
      d.disabled ? "Disabled" : d.online ? "Online" : "Offline",
      d.readings ?? 0,
      d.created_by || "—",
      d.created_at ? new Date(d.created_at).toLocaleDateString("en-PH") : "—",
      d.notes || "—",
    ]);
  }
  const csv = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `silencio_devices_${building?.id || "all"}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
  return rows.length - 1;
}
