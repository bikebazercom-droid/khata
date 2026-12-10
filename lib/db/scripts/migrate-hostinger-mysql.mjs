import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { applyMysqlMigrations } from "./mysql-migration-runner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../../../mysql/migrations");

async function main() {
  if (process.env.HOSTINGER_DATABASE_MIGRATION_CONFIRM !== "apply") {
    console.error(
      "Refusing to apply Hostinger MySQL migrations without HOSTINGER_DATABASE_MIGRATION_CONFIRM=apply.",
    );
    process.exit(1);
  }

  const databaseUrl = process.env.MYSQL_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL (or MYSQL_DATABASE_URL) must be set.");
    process.exit(1);
  }

  const parsed = new URL(databaseUrl);
  if (parsed.protocol !== "mysql:" && parsed.protocol !== "mysql2:") {
    console.error(
      `Expected a mysql:// connection URL, got protocol "${parsed.protocol}".`,
    );
    process.exit(1);
  }

  const connection = await mysql.createConnection({
    uri: databaseUrl,
    multipleStatements: true,
    timezone: "Z",
  });

  try {
    const result = await applyMysqlMigrations(connection, migrationsDir);
    console.log(
      JSON.stringify(
        {
          appliedCount: result.applied.length,
          skippedCount: result.skipped.length,
          applied: result.applied,
          skipped: result.skipped,
        },
        null,
        2,
      ),
    );
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Hostinger MySQL migration failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
