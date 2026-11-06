// Central dark command-center theme tokens for Silencio.
// Import this anywhere you need a color: import { T } from "../theme/tokens";

export const T = {
  bg: "#0B0B0D",
  bg2: "#141417",
  card: "#17171B",
  card2: "#1C1C21",
  line: "#26262C",
  line2: "#323239",
  ink: "#F4F4F5",
  inkSoft: "#A1A1AA",
  inkFaint: "#6B6B73",
  yellow: "#FFD400",
  yellowDeep: "#F5C400",
  yellowDim: "#7A6A12",
  green: "#3DDC84",
  greenDim: "#1a3a28",
  amber: "#FFB020",
  amberDim: "#3a2e10",
  red: "#FF4D4F",
  redDim: "#3a1518",
  off: "#52525B",
  offDim: "#202024",
};

// Status helpers used by the floor map, alerts, and status mixes.
// Fallback only — pass the configured threshold from the dashboard payload
// wherever you have it, so the UI and the alert engine agree on "too loud".
export const THRESHOLD = 43;

export function statusOf(node, threshold = THRESHOLD) {
  if (!node.online) return "offline";
  // A node can be online but not have reported yet; that is not "quiet".
  if (!Number.isFinite(node.dba)) return "pending";
  if (node.dba >= threshold) return "violation";
  if (node.dba >= threshold - 5) return "moderate";
  return "quiet";
}

// Labels describe a table's state RIGHT NOW, which is not the same as an alert.
// A table can read too loud for one second without any alert existing, because
// an alert needs the noise to be sustained and confirmed. The key stays
// "violation" so nothing that switches on it has to change; only the words a
// person reads are different, and "Too loud" is what Live Monitor already said
// while the Floor Map said "Violation" for the identical state.
export const STATUS_META = {
  quiet: { label: "Quiet", color: T.green },
  moderate: { label: "Moderate", color: T.amber },
  violation: { label: "Too loud", color: T.red },
  pending: { label: "No reading", color: T.inkFaint },
  offline: { label: "Offline", color: T.off },
};

// Nodes that have actually reported a level, for maxima and averages.
export function reportingNodes(nodes = []) {
  return nodes.filter((n) => n.online && Number.isFinite(n.dba));
}

export function formatDba(value) {
  return Number.isFinite(value) ? value : "—";
}

// Battery reporting was removed: the ESP8266 has a single ADC and the
// microphone occupies it, so the unit cannot measure its own supply voltage.
// The UI shows "last seen" instead — a real signal the hardware does produce.
// If future hardware reports a battery level, restore a colour helper here.
