import pkg from "pg";
import dotenv from "dotenv";
dotenv.config();

const { Pool } = pkg;

// A pool keeps a few connections open so queries are fast.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Tiny helper so the rest of the code reads cleanly: db.query(sql, [params])
export const db = {
  query: (text, params) => pool.query(text, params),
};