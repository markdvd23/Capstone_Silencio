import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { db } from "./db.js";
import { hashPassword, verifyPassword, signToken } from "./auth.js";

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
    const user = { id: row.id, full_name: row.full_name, email: row.email, role: row.role };
    const token = signToken(user);
    res.json({ ok: true, user, token });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Silencio backend running on http://localhost:${PORT}`));