export function fmtTime(ago) {
  if (ago < 1) return "just now";
  if (ago < 60) return ago + " min ago";
  const h = Math.floor(ago / 60);
  return h + "h " + (ago % 60) + "m ago";
}

export function fmtDur(s) {
  if (s < 60) return s + "s";
  return Math.floor(s / 60) + "m " + (s % 60) + "s";
}

// When a unit last reported. Replaces the old battery readout, which the
// hardware cannot actually measure — see silencio-firmware/.../main.cpp.
export function fmtLastSeen(iso) {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins)) return "never";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}