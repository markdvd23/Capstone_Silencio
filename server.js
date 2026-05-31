import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { db } from "./db.js";
import { hashPassword, verifyPassword, signToken } from "./auth.js";
import jwt from "jsonwebtoken";


dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

// Health check
app.get("/api/health", async (req, res) => {
  try {
    const r = await db.query("SELECT NOW() as now");
    res.json({ ok: true, dbTime: r.rows[0].now });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Create account
app.post("/api/signup", async (req, res) => {
  try {
    const { full_name, email, password, role } = req.body;
    if (!full_name || !email || !password) {
      return res.status(400).json({ ok: false, error: "Missing required fields" });
    }
    const password_hash = await hashPassword(password);
    const safeRole = role === "Library Admin" ? "Library Admin" : "Staff";
    const r = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, email, role`,
      [full_name, email, password_hash, safeRole]
    );
    const user = r.rows[0];
    const token = signToken(user);
    res.json({ ok: true, user, token });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "An account with this email already exists" });
    }
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Login
app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: "Email and password required" });
    }
    const r = await db.query(
      `SELECT id, full_name, email, password_hash, role FROM users WHERE email = $1`,
      [email]
    );
    if (r.rows.length === 0) {
      return res.status(401).json({ ok: false, error: "Invalid email or password" });
    }
    const row = r.rows[0];
    const valid = await verifyPassword(password, row.password_hash);
if (!valid) {
  return res.status(401).json({ ok: false, error: "Invalid email or password" });
}
if (row.is_active === false) {
  return res.status(403).json({ ok: false, error: "This account has been disabled. Please contact your administrator." });
}
    const user = { id: row.id, full_name: row.full_name, email: row.email, role: row.role };
    const token = signToken(user);
    res.json({ ok: true, user, token });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Verify a JWT and return the user info inside, or throw if invalid.
function requireAuth(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new Error("No token provided");
  return jwt.verify(token, process.env.JWT_SECRET);
}

// Update the logged-in user's name and (optionally) password.
app.patch("/api/me", async (req, res) => {
  try {
    const claims = requireAuth(req);
    const { full_name, password } = req.body;

    if (full_name && full_name.length > 120) {
      return res.status(400).json({ ok: false, error: "Name too long" });
    }

    // Build the SQL dynamically based on which fields were provided
    const updates = [];
    const values = [];
    let i = 1;
    if (full_name) { updates.push(`full_name = $${i++}`); values.push(full_name); }
    if (password) {
      const { hashPassword } = await import("./auth.js");
      const hash = await hashPassword(password);
      updates.push(`password_hash = $${i++}`); values.push(hash);
    }
    if (updates.length === 0) {
      return res.status(400).json({ ok: false, error: "Nothing to update" });
    }
    values.push(claims.id);

    const r = await db.query(
      `UPDATE users SET ${updates.join(", ")} WHERE id = $${i}
       RETURNING id, full_name, email, role`,
      values
    );
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(401).json({ ok: false, error: e.message });
  }
});

// ============ ADMIN-ONLY USER MANAGEMENT ============

// Verify the caller is a Library Admin. Throws if not.
function requireAdmin(req) {
  const claims = requireAuth(req);
  if (claims.role !== "Library Admin") {
    const err = new Error("Forbidden: Library Admin only");
    err.code = "FORBIDDEN";
    throw err;
  }
  return claims;
}

// List all users
app.get("/api/users", async (req, res) => {
  try {
    requireAdmin(req);
    const r = await db.query(
      `SELECT id, full_name, email, role, is_active, created_at
       FROM users ORDER BY created_at DESC`
    );
    res.json({ ok: true, users: r.rows });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Create a new user (admin-created, not self-signup)
app.post("/api/users", async (req, res) => {
  try {
    requireAdmin(req);
    const { full_name, email, password, role } = req.body;
    if (!full_name || !email || !password) {
      return res.status(400).json({ ok: false, error: "Missing required fields" });
    }
    const { hashPassword } = await import("./auth.js");
    const password_hash = await hashPassword(password);
    const safeRole = role === "Library Admin" ? "Library Admin" : "Staff";
    const r = await db.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, email, role, is_active, created_at`,
      [full_name, email, password_hash, safeRole]
    );
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    if (e.code === "23505") {
      return res.status(409).json({ ok: false, error: "An account with this email already exists" });
    }
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Update a user's role
// Update a user's role
app.patch("/api/users/:id/role", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const { role } = req.body;
    const targetId = parseInt(req.params.id);
    if (admin.id === targetId) {
      return res.status(400).json({ ok: false, error: "You cannot change your own role" });
    }
    const safeRole = role === "Library Admin" ? "Library Admin" : "Staff";
    const r = await db.query(
      `UPDATE users SET role = $1 WHERE id = $2
       RETURNING id, full_name, email, role, is_active`,
      [safeRole, targetId]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

// Enable / disable a user
app.patch("/api/users/:id/active", async (req, res) => {
  try {
    const admin = requireAdmin(req);
    const { is_active } = req.body;
    const targetId = parseInt(req.params.id);
    if (admin.id === targetId) {
      return res.status(400).json({ ok: false, error: "You cannot disable your own account" });
    }
    const r = await db.query(
      `UPDATE users SET is_active = $1 WHERE id = $2
       RETURNING id, full_name, email, role, is_active`,
      [!!is_active, targetId]
    );
    if (r.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "User not found" });
    }
    res.json({ ok: true, user: r.rows[0] });
  } catch (e) {
    res.status(e.code === "FORBIDDEN" ? 403 : 401).json({ ok: false, error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Silencio backend running on http://localhost:${PORT}`));