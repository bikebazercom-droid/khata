import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const MIGRATION_FILE_PATTERN = /^\d{8}_\d{6}_[a-z0-9_]+\.sql$/;
export const MYSQL_MIGRATION_LOCK_NAME = "banglakhata_mysql_migrations";

export function checksumMigrationSql(sql) {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

export async function loadMysqlMigrationFiles(migrationsDir) {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "en"));

  for (const filename of sqlFiles) {
    if (!MIGRATION_FILE_PATTERN.test(filename)) {
      throw new Error(
        `Invalid migration filename "${filename}". Expected YYYYMMDD_NNNNNN_description.sql.`,
      );
    }
  }

  return Promise.all(
    sqlFiles.map(async (filename) => {
      const sql = await readFile(path.join(migrationsDir, filename), "utf8");
      if (!sql.trim()) {
        throw new Error(`Migration file "${filename}" is empty.`);
      }
      return {
        version: filename,
        sql,
        checksum: checksumMigrationSql(sql),
      };
    }),
  );
}

/**
 * Applies pending MySQL migrations in filename order with SHA-256 checksum
 * verification and a MySQL GET_LOCK advisory lock to prevent concurrent runs.
 *
 * @param {import("mysql2/promise").Connection} connection
 * @param {string} migrationsDir
 */
export async function applyMysqlMigrations(connection, migrationsDir) {
  const migrations = await loadMysqlMigrationFiles(migrationsDir);
  const applied = [];
  const skipped = [];

  const [lockRows] = await connection.query("SELECT GET_LOCK(?, 30) AS acquired", [
    MYSQL_MIGRATION_LOCK_NAME,
  ]);
  const acquired = Number(lockRows?.[0]?.acquired ?? 0);
  if (acquired !== 1) {
    throw new Error("Could not acquire MySQL migration lock; another migration may be running.");
  }

  try {
    await connection.query(`
      CREATE TABLE IF NOT EXISTS \`banglakhata_schema_migrations\` (
        \`version\` VARCHAR(255) NOT NULL,
        \`checksum\` VARCHAR(64) NOT NULL,
        \`applied_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`version\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [existingRows] = await connection.query(
      "SELECT version, checksum FROM `banglakhata_schema_migrations`",
    );
    const existingByVersion = new Map(
      existingRows.map((row) => [row.version, row.checksum]),
    );

    for (const migration of migrations) {
      const recordedChecksum = existingByVersion.get(migration.version);
      if (recordedChecksum !== undefined) {
        if (recordedChecksum !== migration.checksum) {
          throw new Error(
            `Migration "${migration.version}" was modified after it was applied. Create a new migration instead of editing an applied file.`,
          );
        }
        skipped.push(migration.version);
        continue;
      }

      // Note: MySQL DDL causes an implicit commit, so we execute the SQL
      // cleanly and record the migration row immediately upon success.
      await connection.query(migration.sql);
      await connection.query(
        "INSERT INTO `banglakhata_schema_migrations` (`version`, `checksum`) VALUES (?, ?)",
        [migration.version, migration.checksum],
      );
      applied.push(migration.version);
    }

    return { applied, skipped };
  } finally {
    await connection.query("SELECT RELEASE_LOCK(?)", [MYSQL_MIGRATION_LOCK_NAME]).catch(() => {});
  }
}
