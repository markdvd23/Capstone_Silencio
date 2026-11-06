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
export const THRESHOLD = 45;

export function statusOf(node) {
  if (!node.online) return "offline";
  if (node.dba >= THRESHOLD) return "violation";
  if (node.dba >= THRESHOLD - 5) return "moderate";
  return "quiet";
}

export const STATUS_META = {
  quiet: { label: "Quiet", color: T.green },
  moderate: { label: "Moderate", color: T.amber },
  violation: { label: "Violation", color: T.red },
  offline: { label: "Offline", color: T.off },
};

export function batteryColor(b) {
  if (b <= 20) return T.red;
  if (b <= 40) return T.amber;
  return T.green;
}
