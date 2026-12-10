import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyMysqlMigrations,
  checksumMigrationSql,
  loadMysqlMigrationFiles,
  MYSQL_MIGRATION_LOCK_NAME,
} from "./mysql-migration-runner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const realMigrationsDir = path.resolve(__dirname, "../../../mysql/migrations");

function createFakeMysqlConnection(options = {}) {
  const { lockAcquired = 1 } = options;
  const recorded = new Map();
  const executedSql = [];
  let lockReleased = false;

  const connection = {
    async query(sql, params = []) {
      const normalized = sql.trim();
      if (normalized.startsWith("SELECT GET_LOCK")) {
        assert.equal(params[0], MYSQL_MIGRATION_LOCK_NAME);
        return [[{ acquired: lockAcquired }]];
      }
      if (normalized.startsWith("SELECT RELEASE_LOCK")) {
        lockReleased = true;
        return [[{ released: 1 }]];
      }
      if (normalized.startsWith("CREATE TABLE IF NOT EXISTS `banglakhata_schema_migrations`")) {
        return [[]];
      }
      if (normalized.startsWith("SELECT version, checksum FROM `banglakhata_schema_migrations`")) {
        return [
          Array.from(recorded.entries()).map(([version, checksum]) => ({
            version,
            checksum,
          })),
        ];
      }
      if (normalized.startsWith("INSERT INTO `banglakhata_schema_migrations`")) {
        recorded.set(params[0], params[1]);
        return [{ affectedRows: 1 }];
      }
      executedSql.push(sql);
      return [[]];
    },
  };

  return {
    connection,
    recorded,
    executedSql,
    isLockReleased: () => lockReleased,
  };
}

test("loads the real initial Hostinger MySQL migration file cleanly", async () => {
  const migrations = await loadMysqlMigrationFiles(realMigrationsDir);
  assert.ok(migrations.length >= 1, "Expected at least one MySQL migration");
  const initial = migrations[0];
  assert.equal(initial.version, "20261210_000001_initial_mysql_schema.sql");
  assert.equal(initial.checksum, checksumMigrationSql(initial.sql));
  assert.match(initial.sql, /CREATE TABLE IF NOT EXISTS `businesses`/);
  assert.match(initial.sql, /CREATE TABLE IF NOT EXISTS `realtime_events`/);
  assert.match(initial.sql, /CREATE TABLE IF NOT EXISTS `otp_rate_limit_counters`/);
});

test("applies pending MySQL migrations once and skips them on re-run", async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), "bk-mysql-mig-"));
  try {
    await writeFile(
      path.join(tempDir, "20261210_000001_first.sql"),
      "CREATE TABLE t1 (id INT PRIMARY KEY);\n",
      "utf8",
    );
    await writeFile(
      path.join(tempDir, "20261210_000002_second.sql"),
      "CREATE TABLE t2 (id INT PRIMARY KEY);\n",
      "utf8",
    );

    const fake = createFakeMysqlConnection();
    const firstRun = await applyMysqlMigrations(fake.connection, tempDir);
    assert.deepEqual(firstRun.applied, [
      "20261210_000001_first.sql",
      "20261210_000002_second.sql",
    ]);
    assert.deepEqual(firstRun.skipped, []);
    assert.equal(fake.executedSql.length, 2);
    assert.equal(fake.isLockReleased(), true);

    const secondRun = await applyMysqlMigrations(fake.connection, tempDir);
    assert.deepEqual(secondRun.applied, []);
    assert.deepEqual(secondRun.skipped, [
      "20261210_000001_first.sql",
      "20261210_000002_second.sql",
    ]);
    assert.equal(fake.executedSql.length, 2);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("rejects modified migration files after they have been applied", async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), "bk-mysql-mig-drift-"));
  try {
    const filePath = path.join(tempDir, "20261210_000001_first.sql");
    await writeFile(filePath, "CREATE TABLE t1 (id INT PRIMARY KEY);\n", "utf8");

    const fake = createFakeMysqlConnection();
    await applyMysqlMigrations(fake.connection, tempDir);

    await writeFile(filePath, "CREATE TABLE t1 (id BIGINT PRIMARY KEY);\n", "utf8");
    await assert.rejects(
      () => applyMysqlMigrations(fake.connection, tempDir),
      /modified after it was applied/,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("fails closed when the MySQL migration lock cannot be acquired", async () => {
  const fake = createFakeMysqlConnection({ lockAcquired: 0 });
  await assert.rejects(
    () => applyMysqlMigrations(fake.connection, realMigrationsDir),
    /Could not acquire MySQL migration lock/,
  );
});
