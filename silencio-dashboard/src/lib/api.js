const API_BASE = "http://localhost:4000";

// Wrap fetch with JSON handling and clean error messages.
async function request(path, options = {}) {
  const res = await fetch(API_BASE + path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: "Server returned non-JSON" }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  signup: (body) => request("/api/signup", { method: "POST", body: JSON.stringify(body) }),
  login:  (body) => request("/api/login",  { method: "POST", body: JSON.stringify(body) }),
  updateMe: (body) => request("/api/me", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${session.token()}` },
    body: JSON.stringify(body),
  }),
};

// Token + user persistence in the browser
export const session = {
  save: (user, token) => {
    localStorage.setItem("silencio_user", JSON.stringify(user));
    localStorage.setItem("silencio_token", token);
  },
  user: () => {
    const u = localStorage.getItem("silencio_user");
    return u ? JSON.parse(u) : null;
  },
  token: () => localStorage.getItem("silencio_token"),
  clear: () => {
    localStorage.removeItem("silencio_user");
    localStorage.removeItem("silencio_token");
  },
};