import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "./schema";

function resolveMysqlUrl(): string {
  const useHostingerPreviewDatabase =
    process.env.NODE_ENV === "development" &&
    process.env.PREVIEW_USE_HOSTINGER_MYSQL === "true";
  const url = useHostingerPreviewDatabase
    ? process.env.HOSTINGER_MYSQL_URL?.trim()
    : process.env.MYSQL_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) {
    if (useHostingerPreviewDatabase) {
      throw new Error(
        "HOSTINGER_MYSQL_URL is required when PREVIEW_USE_HOSTINGER_MYSQL=true.",
      );
    }
    throw new Error(
      "DATABASE_URL (or MYSQL_DATABASE_URL) must be set to a MySQL connection string.",
    );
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
