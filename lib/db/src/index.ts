import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema";

function resolveMysqlUrl(): string {
  const url =
    process.env.MYSQL_DATABASE_URL?.trim() ||
    (process.env.NODE_ENV === "development" ? process.env.HOSTINGER_MYSQL_URL?.trim() : undefined) ||
    process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL (or MYSQL_DATABASE_URL) must be set to a MySQL connection string.",
    );
  }
  if (!/^mysql(?:2)?:\/\//i.test(url)) {
    throw new Error("The app database connection must use a MySQL URL.");
  }
  return url;
}

const connectionUri = resolveMysqlUrl();

export const pool = mysql.createPool({
  uri: connectionUri,
  timezone: "Z",
  dateStrings: false,
  waitForConnections: true,
  connectionLimit: 10,
  enableKeepAlive: true,
});

export const db = drizzle(pool, { schema, mode: "default" });

// Keep health probes isolated from normal database traffic and bound both
// connection acquisition and query execution so a stalled probe can't occupy
// the application pool indefinitely.
export const readinessPool = mysql.createPool({
  uri: connectionUri,
  timezone: "Z",
  dateStrings: false,
  connectionLimit: 1,
  connectTimeout: 2_000,
  waitForConnections: true,
  queueLimit: 1,
});

export const readinessDb = drizzle(readinessPool, { schema, mode: "default" });

export * from "./schema";
