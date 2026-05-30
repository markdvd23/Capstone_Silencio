import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { db } from "./db.js";

dotenv.config();
const app = express();
app.use(cors());          // allow the React dashboard to call us
app.use(express.json());  // parse JSON request bodies

// Health check — proves the server is alive and talking to PostgreSQL.
app.get("/api/health", async (req, res) => {
  try {
    const r = await db.query("SELECT NOW() as now");
    res.json({ ok: true, dbTime: r.rows[0].now });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Silencio backend running on http://localhost:${PORT}`));