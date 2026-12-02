import pkg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pkg;

// SSL is needed when the database is reached over the internet (a hosted
// Postgres's public URL, Neon, Supabase). It is not needed for a local server
// or for Railway's private network address (*.railway.internal).
//   DATABASE_SSL=true   force SSL on
//   DATABASE_SSL=false  force SSL off
//   unset               on if the URL asks for it (sslmode=require), else off
function sslSetting() {
  const flag = (process.env.DATABASE_SSL || "").trim().toLowerCase();
  if (flag === "true") return { rejectUnauthorized: false };
  if (flag === "false") return undefined;
  return /sslmode=(require|verify-ca|verify-full)/i.test(process.env.DATABASE_URL || "")
    ? { rejectUnauthorized: false }
    : undefined;
}

// Every session runs on library time. Room baselines are keyed by
// EXTRACT(HOUR FROM created_at) in SQL, and a hosted Postgres runs on UTC - the
// hourly profiles and report dates would silently shift by 8 hours.
const DB_TIMEZONE = process.env.DB_TIMEZONE || "Asia/Manila";

// A pool keeps a few connections open so queries are fast.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: sslSetting(),
  options: `-c TimeZone=${DB_TIMEZONE}`,
});

// Tiny helper so the rest of the code reads cleanly: db.query(sql, [params])
export const db = {
  query: (text, params) => pool.query(text, params),
};
