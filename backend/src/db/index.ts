import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import dotenv from "dotenv";
import path from "path";

if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
}

const connectionString =
  process.env.DATABASE_URL ||
  `postgres://${process.env.POSTGRES_USER}:${process.env.POSTGRES_PASSWORD}@localhost:${process.env.DB_PORT || 5432}/${process.env.POSTGRES_DB}`;

const pool = new Pool({
  connectionString,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on("error", (err) => {
  const pgCode =
    typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : undefined;

  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "ERROR",
      component: "PostgresPool",
      operation: "idle_client",
      failureType: err.name || "PoolError",
      ...(pgCode ? { dbCode: pgCode } : {}),
      outcome: "Idle DB connection dropped; pool will reconnect on next query",
    }),
  );
});

export const db = drizzle(pool, { schema });
