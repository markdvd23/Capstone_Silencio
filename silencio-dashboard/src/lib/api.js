const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

// Pages you can reach without a token. Bouncing to "/" from one of these would
// reload the page we are already on, which on the login screen means a loop.
const PUBLIC_PATHS = ["/", "/create-account", "/forgot-password", "/reset-password"];

function bounceToLogin() {
  if (typeof window === "undefined") return;
  if (PUBLIC_PATHS.includes(window.location.pathname)) return;
  window.location.href = "/";
}

// Wrap fetch with JSON handling and clean error messages.
async function request(path, options = {}) {
  const { headers = {}, ...rest } = options;
  const res = await fetch(API_BASE + path, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });

  let data;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else {
    const text = await res.text().catch(() => "");
    data = { ok: false, error: text ? `${res.status} ${res.statusText}: ${text}` : `Request failed (${res.status})` };
  }

  if (!res.ok || data.ok === false) {
    const errorMessage = data.error || `Request failed (${res.status})`;
    if (res.status === 401) {
      session.clear();
      bounceToLogin();
    }
    throw new Error(errorMessage);
  }
  return data;
}

// Every authenticated call sends the same header; build it in one place so a
// newly protected endpoint cannot be left without one.
function authHeaders() {
  return { Authorization: `Bearer ${session.token()}` };
}

export const api = {
  getBuildings: () => request("/api/buildings", { method: "GET", headers: authHeaders() }),
  getDashboard: (buildingId) => request(`/api/dashboard/${buildingId}`, { method: "GET", headers: authHeaders() }),
  getDashboardSummaries: () => request("/api/dashboard/summaries", { method: "GET", headers: authHeaders() }),
  signup: (body) => request("/api/signup", { method: "POST", body: JSON.stringify(body) }),
  login:  (body) => request("/api/login",  { method: "POST", body: JSON.stringify(body) }),
  setupMfa: () => request("/api/mfa/setup", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  enableMfa: (code) => request("/api/mfa/enable", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify({ code }),
  }),
  getMe: () => request("/api/me", {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  updateMe: (body) => request("/api/me", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
  listUsers: () => request("/api/users", {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  createUser: (body) => request("/api/users", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
  setUserRole: (id, role) => request(`/api/users/${id}/role`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify({ role }),
  }),
  setUserActive: (id, is_active) => request(`/api/users/${id}/active`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify({ is_active }),
  }),
  setUserBuilding: (id, building_id) => request(`/api/users/${id}/building`, {
    method: "PATCH",
    headers: authHeaders(),
    body: JSON.stringify({ building_id }),
  }),
  declineAdminRequest: (id) => request(`/api/users/${id}/admin-request`, {
    method: "DELETE",
    headers: authHeaders(),
  }),
  deleteUser: (id) => request(`/api/users/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  listDevices: () => request("/api/devices", {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  createDevice: (body) => request("/api/devices", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
  updateDevice: (id, body) => request(`/api/devices/${id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
  deleteDevice: (id) => request(`/api/devices/${id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  // The server derives the next node id from the ids already registered, so the
  // form does not have to guess one and cannot produce a duplicate.
  nextNodeId: (buildingId) => request(`/api/devices/next-id?building_id=${encodeURIComponent(buildingId)}`, {
    method: "GET",
    headers: authHeaders(),
  }),
  myActivity: () => request("/api/me/activity", { method: "GET", headers: authHeaders() }),
  disableMfa: (password) => request("/api/mfa/disable", {
    method: "POST", headers: authHeaders(), body: JSON.stringify({ password }),
  }),
  listFloors: () => request("/api/floors", { method: "GET", headers: authHeaders() }),
  createFloor: (body) => request("/api/floors", {
    method: "POST", headers: authHeaders(), body: JSON.stringify(body),
  }),
  updateFloor: (id, body) => request(`/api/floors/${id}`, {
    method: "PATCH", headers: authHeaders(), body: JSON.stringify(body),
  }),
  deleteFloor: (id) => request(`/api/floors/${id}`, { method: "DELETE", headers: authHeaders() }),
  createBuilding: (body) => request("/api/buildings", {
    method: "POST", headers: authHeaders(), body: JSON.stringify(body),
  }),
  updateBuilding: (id, body) => request(`/api/buildings/${id}`, {
    method: "PATCH", headers: authHeaders(), body: JSON.stringify(body),
  }),
  deleteBuilding: (id) => request(`/api/buildings/${id}`, { method: "DELETE", headers: authHeaders() }),
  listNotifications: () => request("/api/notifications", {
    method: "GET",
    headers: authHeaders(),
  }),
  listCoordinators: (buildingId) => request(
    buildingId ? `/api/coordinators?buildingId=${encodeURIComponent(buildingId)}` : "/api/coordinators",
    { method: "GET", headers: authHeaders() }
  ),
  getEmailStatus: () => request("/api/email/status", {
    method: "GET",
    headers: authHeaders(),
  }),
  sendTestEmail: () => request("/api/email/test", {
    method: "POST",
    headers: authHeaders(),
  }),
  listBaselines: (buildingId) => request(
    buildingId ? `/api/baselines?buildingId=${encodeURIComponent(buildingId)}` : "/api/baselines",
    { method: "GET", headers: authHeaders() }
  ),
  recomputeBaselines: () => request("/api/baselines/recompute", {
    method: "POST",
    headers: authHeaders(),
  }),
  snoozeDevice: (nodeId, minutes, reason) => request(`/api/devices/${encodeURIComponent(nodeId)}/snooze`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ minutes, reason }),
  }),
  resumeDevice: (nodeId) => request(`/api/devices/${encodeURIComponent(nodeId)}/snooze`, {
    method: "DELETE",
    headers: authHeaders(),
  }),
  listIncidents: (buildingId) => request(
    buildingId ? `/api/incidents?buildingId=${encodeURIComponent(buildingId)}` : "/api/incidents",
    { method: "GET", headers: authHeaders() }
  ),
  logIncident: (body) => request("/api/incidents", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(body),
  }),
  listViolationOutcomes: () => request("/api/violation-outcomes", {
    method: "GET",
    headers: authHeaders(),
  }),
  acknowledgeViolation: (id, outcome, note) => request(`/api/violations/${id}/acknowledge`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ outcome, note }),
  }),
  getPasswordResetAvailability: () => request("/api/password-reset/availability", { method: "GET" }),
  requestPasswordReset: (email) => request("/api/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  }),
  confirmPasswordReset: (token, password) => request("/api/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  }),
  saveFloorPosition: (body) => request("/api/floor-position", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
  listSecurityAlerts: () => request("/api/security/alerts", {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  resolveSecurityAlert: (id) => request(`/api/security/alerts/${id}/resolve`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  getSettings: () => request("/api/settings", {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token()}` },
  }),
  saveSettings: (body) => request("/api/settings", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
};

// Token + user persistence in the browser.
//
// The data providers sit above the router, so they never remount on sign-in.
// Broadcasting the change lets them start (and stop) fetching at the right
// moment instead of hammering authenticated endpoints from the login screen.
export const SESSION_EVENT = "silencio:session";

function announceSessionChange() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SESSION_EVENT));
}

export const session = {
  save: (user, token) => {
    localStorage.setItem("silencio_user", JSON.stringify(user));
    localStorage.setItem("silencio_token", token);
    announceSessionChange();
  },
  user: () => {
    const raw = localStorage.getItem("silencio_user");
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      localStorage.removeItem("silencio_user");
      return null;
    }
  },
  token: () => localStorage.getItem("silencio_token"),
  isAuthenticated: () => Boolean(localStorage.getItem("silencio_token")),
  clear: () => {
    localStorage.removeItem("silencio_user");
    localStorage.removeItem("silencio_token");
    announceSessionChange();
  },
};