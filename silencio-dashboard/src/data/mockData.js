// Mock sensor data — mirrors your PostgreSQL/TimescaleDB schema.
// When you build the backend, replace these imports with live data
// arriving over your WebSocket connection.

export const seedNodes = [
  { id: "ND-01", table: "T-01", zone: "Silent Study", dba: 38, battery: 92, online: true },
  { id: "ND-02", table: "T-02", zone: "Silent Study", dba: 41, battery: 88, online: true },
  { id: "ND-03", table: "T-03", zone: "Silent Study", dba: 57, battery: 74, online: true },
  { id: "ND-04", table: "T-04", zone: "Reading Area", dba: 44, battery: 61, online: true },
  { id: "ND-05", table: "T-05", zone: "Reading Area", dba: 39, battery: 45, online: true },
  { id: "ND-06", table: "T-06", zone: "Reading Area", dba: 52, battery: 30, online: true },
  { id: "ND-07", table: "T-07", zone: "Reference", dba: 36, battery: 15, online: true },
  { id: "ND-08", table: "T-08", zone: "Reference", dba: 42, battery: 80, online: true },
  { id: "ND-09", table: "T-09", zone: "Periodicals", dba: 48, battery: 67, online: true },
  { id: "ND-10", table: "T-10", zone: "Periodicals", dba: 0, battery: 0, online: false },
  { id: "ND-11", table: "T-11", zone: "Silent Study", dba: 40, battery: 55, online: true },
  { id: "ND-12", table: "T-12", zone: "Reading Area", dba: 61, battery: 83, online: true },
];

// Table positions on the floor map SVG (grid coordinates).
export const FLOOR = {
  "T-01": { x: 60, y: 70 }, "T-02": { x: 180, y: 70 }, "T-03": { x: 300, y: 70 },
  "T-04": { x: 60, y: 190 }, "T-05": { x: 180, y: 190 }, "T-06": { x: 300, y: 190 },
  "T-07": { x: 520, y: 70 }, "T-08": { x: 640, y: 70 },
  "T-09": { x: 520, y: 190 }, "T-10": { x: 640, y: 190 },
  "T-11": { x: 420, y: 70 }, "T-12": { x: 420, y: 190 },
};

export const initialViolations = [
  { key: "V1000", node: "ND-03", table: "T-03", zone: "Silent Study", dba: 57, dur: 84, ago: 3, ack: false },
  { key: "V1001", node: "ND-12", table: "T-12", zone: "Reading Area", dba: 61, dur: 142, ago: 11, ack: false },
  { key: "V1002", node: "ND-06", table: "T-06", zone: "Reading Area", dba: 52, dur: 38, ago: 26, ack: true },
  { key: "V1003", node: "ND-03", table: "T-03", zone: "Silent Study", dba: 55, dur: 67, ago: 48, ack: true },
  { key: "V1004", node: "ND-09", table: "T-09", zone: "Periodicals", dba: 49, dur: 22, ago: 73, ack: true },
];

export const byHour = [
  { h: "8a", v: 2 }, { h: "9a", v: 5 }, { h: "10a", v: 9 }, { h: "11a", v: 14 }, { h: "12p", v: 11 },
  { h: "1p", v: 18 }, { h: "2p", v: 22 }, { h: "3p", v: 16 }, { h: "4p", v: 12 }, { h: "5p", v: 7 },
];

export const byDay = [
  { d: "Mon", v: 34 }, { d: "Tue", v: 41 }, { d: "Wed", v: 52 },
  { d: "Thu", v: 38 }, { d: "Fri", v: 47 }, { d: "Sat", v: 19 },
];

export const byTable = [
  { t: "T-03", v: 28 }, { t: "T-12", v: 24 }, { t: "T-06", v: 17 },
  { t: "T-09", v: 11 }, { t: "T-05", v: 6 },
];

// A short live-ish trend for the Overview hero chart.
export const liveTrend = [40, 43, 47, 44, 49, 52, 48, 45, 55, 58, 61, 57, 53, 49, 52, 56, 61, 58, 54, 50]
  .map((dba, t) => ({ t, dba }));

export function fmtTime(ago) {
  // crude relative-time label for the mock "ago" minutes
  if (ago < 1) return "just now";
  if (ago < 60) return ago + " min ago";
  const h = Math.floor(ago / 60);
  return h + "h " + (ago % 60) + "m ago";
}

export function fmtDur(s) {
  if (s < 60) return s + "s";
  return Math.floor(s / 60) + "m " + (s % 60) + "s";
}
