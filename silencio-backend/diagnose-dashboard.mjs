import dotenv from "dotenv";
import pg from "pg";

dotenv.config();
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  const result = await client.query(`SELECT d.node_id, d.table_name, d.zone, d.building_id, d.battery, d.online, d.last_seen,
    latest.raw_adc AS latest_raw_adc, latest.calibrated_dba AS latest_calibrated_dba,
    latest.moving_average_dba AS latest_moving_average_dba, latest.created_at AS latest_reading_at
    FROM devices d LEFT JOIN LATERAL (
      SELECT raw_adc, calibrated_dba, moving_average_dba, created_at FROM noise_readings
      WHERE node_id = d.node_id ORDER BY created_at DESC LIMIT 1
    ) latest ON TRUE WHERE d.building_id = $1 ORDER BY d.table_name, d.node_id`, ["B1"]);
  console.table(result.rows);
} catch (error) {
  console.error(error.message);
}
await client.end();
