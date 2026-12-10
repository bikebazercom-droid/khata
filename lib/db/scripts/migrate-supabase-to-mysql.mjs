import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import mysql from "mysql2/promise";
import { applyMysqlMigrations, loadMysqlMigrationFiles } from "./mysql-migration-runner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mysqlMigrationsDir = path.resolve(__dirname, "../../../mysql/migrations");

/**
 * All 24 persistent application tables in strict foreign-key topological order.
 * `realtime_events` is ephemeral and starts empty in MySQL.
 */
export const MIGRATION_TABLES = [
  {
    name: "businesses",
    pk: ["id"],
    columns: ["id", "name", "created_at"],
  },
  {
    name: "app_users",
    pk: ["id"],
    columns: [
      "id",
      "clerk_user_id",
      "firebase_uid",
      "supabase_uid",
      "phone",
      "verified_email",
      "language",
      "phone_session_version",
      "business_id",
      "role",
      "display_name",
      "created_at",
      "login_source",
      "device_meta",
      "last_login",
      "last_logout",
      "status",
      "worker_access_deleted_at",
      "adjustment_party_ids",
    ],
    jsonColumns: new Set(["adjustment_party_ids"]),
    defaults: { adjustment_party_ids: [] },
  },
  {
    name: "app_user_login_sessions",
    pk: ["user_id", "session_id"],
    columns: ["user_id", "session_id", "revoked_at"],
  },
  {
    name: "business_settings",
    pk: ["id"],
    columns: ["id", "business_id", "store_name", "language", "online_collection_balance"],
  },
  {
    name: "parties",
    pk: ["id"],
    columns: [
      "id",
      "business_id",
      "name",
      "phone",
      "role",
      "current_balance",
      "balance_type",
      "due_date",
      "last_transaction_at",
      "created_at",
    ],
    dateOnlyColumns: new Set(["due_date"]),
  },
  {
    name: "ledger_entries",
    pk: ["id"],
    columns: [
      "id",
      "party_id",
      "created_by_user_id",
      "type",
      "amount",
      "description",
      "bill_reference",
      "bill_image",
      "due_date",
      "created_at",
      "is_transfer",
      "transfer_party_id",
      "linked_entry_id",
    ],
    booleanColumns: new Set(["is_transfer"]),
    dateOnlyColumns: new Set(["due_date"]),
    deferredSelfReference: "linked_entry_id",
  },
  {
    name: "ledger_request_receipts",
    pk: ["id"],
    columns: [
      "id",
      "business_id",
      "actor_id",
      "client_request_id",
      "fingerprint",
      "source_entry",
      "created_at",
    ],
    jsonColumns: new Set(["source_entry"]),
  },
  {
    name: "user_businesses",
    pk: ["user_id", "business_id"],
    columns: ["user_id", "business_id", "created_at"],
  },
  {
    name: "worker_invites",
    pk: ["id"],
    columns: [
      "id",
      "business_id",
      "email",
      "phone",
      "pending_email",
      "pending_phone",
      "party_ids",
      "adjustment_party_ids",
      "status",
      "created_at",
      "claimed_at",
      "claimed_user_id",
    ],
    jsonColumns: new Set(["party_ids", "adjustment_party_ids"]),
    defaults: { party_ids: [], adjustment_party_ids: [] },
    transformRow: (row) => ({
      ...row,
      pending_email: row.status === "pending" ? (row.email ?? null) : null,
      pending_phone: row.status === "pending" ? (row.phone ?? null) : null,
    }),
  },
  {
    name: "worker_party_assignments",
    pk: ["user_id", "party_id"],
    columns: ["user_id", "party_id", "created_at"],
  },
  {
    name: "otp_codes",
    pk: ["id"],
    columns: ["id", "phone", "code", "verified", "expires_at", "created_at"],
    booleanColumns: new Set(["verified"]),
  },
  {
    name: "otp_rate_limit_counters",
    pk: ["scope", "key_hash"],
    columns: ["scope", "key_hash", "total_hits", "reset_at"],
  },
  {
    name: "admin_otp_config",
    pk: ["id"],
    columns: [
      "id",
      "gateway_url",
      "api_key",
      "remaining_balance",
      "updated_at",
      "enabled",
      "sender",
    ],
    booleanColumns: new Set(["enabled"]),
  },
  {
    name: "user_login_events",
    pk: ["id"],
    columns: ["id", "user_id", "occurred_at", "ip", "device", "auth_method", "source"],
  },
  {
    name: "user_presence",
    pk: ["user_id", "session_id"],
    columns: ["user_id", "session_id", "last_seen_at"],
  },
  {
    name: "blocked_ips",
    pk: ["ip"],
    columns: ["ip", "reason", "created_at"],
  },
  {
    name: "preapproved_logins",
    pk: ["id"],
    columns: ["id", "kind", "identifier", "note", "created_at"],
  },
  {
    name: "user_login_attempts",
    pk: ["id"],
    columns: [
      "id",
      "identifier",
      "auth_method",
      "stage",
      "error_code",
      "ip",
      "device",
      "occurred_at",
    ],
  },
  {
    name: "download_configs",
    pk: ["id"],
    columns: [
      "id",
      "android_store_url",
      "android_apk_url",
      "ios_store_url",
      "website_url",
      "support_phone",
      "support_email",
      "windows_exe_url",
      "updated_at",
    ],
  },
  {
    name: "notifications",
    pk: ["id"],
    columns: [
      "id",
      "business_id",
      "recipient_user_id",
      "actor_user_id",
      "actor_name",
      "party_id",
      "party_name",
      "entry_id",
      "entry_count",
      "created_at",
      "read_at",
    ],
  },
  {
    name: "owner_push_tokens",
    pk: ["id"],
    columns: ["id", "user_id", "token", "platform", "updated_at"],
  },
  {
    name: "staff_personnel",
    pk: ["id"],
    columns: ["id", "business_id", "name", "queue_order", "created_at"],
  },
  {
    name: "staff_deployment_logs",
    pk: ["id"],
    columns: ["id", "business_id", "staff_id", "staff_name", "destination", "deployed_at"],
  },
  {
    name: "staff_destinations",
    pk: ["id"],
    columns: ["id", "business_id", "name", "created_at"],
  },
];

export function normalizeDateOnly(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  return match ? match[1] : str.slice(0, 10);
}

export function normalizeMysqlValue(table, column, rawValue) {
  let value = rawValue;
  if (value === undefined && table.defaults && column in table.defaults) {
    value = table.defaults[column];
  }
  if (value === undefined) return null;

  if (table.jsonColumns?.has(column)) {
    const resolved = value === null ? (table.defaults?.[column] ?? []) : value;
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  }

  if (table.booleanColumns?.has(column)) {
    if (value === null) return 0;
    return value === true || value === 1 || value === "1" || value === "t" ? 1 : 0;
  }

  if (table.dateOnlyColumns?.has(column)) {
    return normalizeDateOnly(value);
  }

  return value;
}

export function buildUpsertSql(table, rowCount) {
  const colsSql = table.columns.map((c) => `\`${c}\``).join(", ");
  const singleRowPlaceholders = `(${table.columns.map(() => "?").join(", ")})`;
  const valuesSql = Array.from({ length: rowCount }, () => singleRowPlaceholders).join(", ");
  const pkSet = new Set(table.pk);
  const updateCols = table.columns.filter((c) => !pkSet.has(c));
  const updateSql =
    updateCols.length > 0
      ? updateCols.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(", ")
      : `\`${table.pk[0]}\` = VALUES(\`${table.pk[0]}\`)`;
  return `INSERT INTO \`${table.name}\` (${colsSql}) VALUES ${valuesSql} ON DUPLICATE KEY UPDATE ${updateSql}`;
}

async function getPgExistingTables(pgClient) {
  const res = await pgClient.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function getPgTableColumns(pgClient, tableName) {
  const res = await pgClient.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  return new Set(res.rows.map((r) => r.column_name));
}

async function fetchPgBalanceSummary(pgClient, pgTables) {
  const summary = {
    partiesByType: {},
    partiesNetSigned: "0.00",
    ledgerByType: {},
  };
  if (pgTables.has("parties")) {
    const res = await pgClient.query(`
      SELECT
        balance_type,
        COUNT(*)::int AS cnt,
        COALESCE(SUM(current_balance), 0)::numeric(24,2)::text AS total
      FROM public.parties
      GROUP BY balance_type
    `);
    for (const row of res.rows) {
      summary.partiesByType[row.balance_type] = { count: row.cnt, total: row.total };
    }
    const netRes = await pgClient.query(`
      SELECT COALESCE(
        SUM(CASE WHEN balance_type = 'YOU_WILL_GIVE' THEN -current_balance ELSE current_balance END),
        0
      )::numeric(24,2)::text AS net_signed
      FROM public.parties
    `);
    summary.partiesNetSigned = netRes.rows[0]?.net_signed ?? "0.00";
  }
  if (pgTables.has("ledger_entries")) {
    const res = await pgClient.query(`
      SELECT
        type,
        COUNT(*)::int AS cnt,
        COALESCE(SUM(amount), 0)::numeric(24,2)::text AS total
      FROM public.ledger_entries
      GROUP BY type
    `);
    for (const row of res.rows) {
      summary.ledgerByType[row.type] = { count: row.cnt, total: row.total };
    }
  }
  return summary;
}

async function fetchMysqlBalanceSummary(mysqlConn) {
  const summary = {
    partiesByType: {},
    partiesNetSigned: "0.00",
    ledgerByType: {},
  };
  const [partyRows] = await mysqlConn.query(`
    SELECT
      balance_type,
      COUNT(*) AS cnt,
      CAST(COALESCE(SUM(current_balance), 0) AS CHAR) AS total
    FROM \`parties\`
    GROUP BY balance_type
  `);
  for (const row of partyRows) {
    summary.partiesByType[row.balance_type] = {
      count: Number(row.cnt),
      total: Number(row.total).toFixed(2),
    };
  }
  const [netRows] = await mysqlConn.query(`
    SELECT CAST(
      COALESCE(SUM(CASE WHEN balance_type = 'YOU_WILL_GIVE' THEN -current_balance ELSE current_balance END), 0)
      AS CHAR
    ) AS net_signed
    FROM \`parties\`
  `);
  summary.partiesNetSigned = Number(netRows[0]?.net_signed ?? 0).toFixed(2);

  const [ledgerRows] = await mysqlConn.query(`
    SELECT
      type,
      COUNT(*) AS cnt,
      CAST(COALESCE(SUM(amount), 0) AS CHAR) AS total
    FROM \`ledger_entries\`
    GROUP BY type
  `);
  for (const row of ledgerRows) {
    summary.ledgerByType[row.type] = {
      count: Number(row.cnt),
      total: Number(row.total).toFixed(2),
    };
  }
  return summary;
}

export async function runSupabaseToMysqlMigration({
  pgClient,
  mysqlConn,
  apply = false,
  batchSize = 200,
  migrationsDir = mysqlMigrationsDir,
}) {
  const pgTables = await getPgExistingTables(pgClient);
  const report = {
    mode: apply ? "apply" : "dry-run",
    tables: [],
    sourceBalances: await fetchPgBalanceSummary(pgClient, pgTables),
    targetBalances: null,
    mismatches: [],
  };

  if (apply) {
    await applyMysqlMigrations(mysqlConn, migrationsDir);
    await mysqlConn.beginTransaction();
  }

  const deferredUpdates = [];

  try {
    for (const table of MIGRATION_TABLES) {
      if (!pgTables.has(table.name)) {
        report.tables.push({
          name: table.name,
          sourceCount: 0,
          targetCount: null,
          note: "absent_in_source",
        });
        continue;
      }

      const pgCols = await getPgTableColumns(pgClient, table.name);
      const selectableCols = table.columns.filter((c) => pgCols.has(c));
      const selectSql = `SELECT ${selectableCols.map((c) => `"${c}"`).join(", ")} FROM public."${table.name}"`;
      const { rows } = await pgClient.query(selectSql);

      if (!apply) {
        report.tables.push({
          name: table.name,
          sourceCount: rows.length,
          targetCount: null,
        });
        continue;
      }

      for (let i = 0; i < rows.length; i += batchSize) {
        const chunk = rows.slice(i, i + batchSize);
        const params = [];
        for (const rawRow of chunk) {
          const transformed = table.transformRow ? table.transformRow(rawRow) : rawRow;
          for (const col of table.columns) {
            if (table.deferredSelfReference === col) {
              if (transformed[col] != null) {
                deferredUpdates.push({
                  table: table.name,
                  id: transformed.id,
                  column: col,
                  value: transformed[col],
                });
              }
              params.push(null);
            } else {
              params.push(normalizeMysqlValue(table, col, transformed[col]));
            }
          }
        }
        const sql = buildUpsertSql(table, chunk.length);
        await mysqlConn.query(sql, params);
      }

      report.tables.push({
        name: table.name,
        sourceCount: rows.length,
        targetCount: null,
      });
    }

    if (apply) {
      for (const upd of deferredUpdates) {
        await mysqlConn.query(
          `UPDATE \`${upd.table}\` SET \`${upd.column}\` = ? WHERE \`id\` = ?`,
          [upd.value, upd.id],
        );
      }
      await mysqlConn.commit();
    }
  } catch (err) {
    if (apply) {
      await mysqlConn.rollback().catch(() => {});
    }
    throw err;
  }

  if (mysqlConn && apply) {
    for (const entry of report.tables) {
      const [cntRows] = await mysqlConn.query(
        `SELECT COUNT(*) AS cnt FROM \`${entry.name}\``,
      );
      entry.targetCount = Number(cntRows[0]?.cnt ?? 0);
      if (entry.targetCount !== entry.sourceCount) {
        report.mismatches.push(
          `Row count mismatch on ${entry.name}: source=${entry.sourceCount}, target=${entry.targetCount}`,
        );
      }
    }

    report.targetBalances = await fetchMysqlBalanceSummary(mysqlConn);
    if (report.sourceBalances.partiesNetSigned !== report.targetBalances.partiesNetSigned) {
      report.mismatches.push(
        `Net signed party balance mismatch: source=${report.sourceBalances.partiesNetSigned}, target=${report.targetBalances.partiesNetSigned}`,
      );
    }
    for (const bType of ["YOU_WILL_GET", "YOU_WILL_GIVE"]) {
      const src = report.sourceBalances.partiesByType[bType] ?? { count: 0, total: "0.00" };
      const dst = report.targetBalances.partiesByType[bType] ?? { count: 0, total: "0.00" };
      if (src.count !== dst.count || src.total !== dst.total) {
        report.mismatches.push(
          `Party ${bType} mismatch: source=${JSON.stringify(src)}, target=${JSON.stringify(dst)}`,
        );
      }
    }
    for (const lType of ["YOU_GAVE", "YOU_GOT"]) {
      const src = report.sourceBalances.ledgerByType[lType] ?? { count: 0, total: "0.00" };
      const dst = report.targetBalances.ledgerByType[lType] ?? { count: 0, total: "0.00" };
      if (src.count !== dst.count || src.total !== dst.total) {
        report.mismatches.push(
          `Ledger ${lType} mismatch: source=${JSON.stringify(src)}, target=${JSON.stringify(dst)}`,
        );
      }
    }
  }

  return report;
}

export function formatSqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (value instanceof Date) {
    const iso = value.toISOString();
    return `'${iso.slice(0, 10)} ${iso.slice(11, 23)}'`;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  return mysql.escape(String(value));
}

export async function exportSupabaseToMysqlSql({
  pgClient,
  migrationsDir = mysqlMigrationsDir,
  batchSize = 100,
}) {
  const pgTables = await getPgExistingTables(pgClient);
  const migrations = await loadMysqlMigrationFiles(migrationsDir);
  const sourceBalances = await fetchPgBalanceSummary(pgClient, pgTables);
  const chunks = [];
  const tableCounts = [];
  const deferredUpdates = [];

  chunks.push(
    "-- BanglaKhata Supabase PostgreSQL -> Hostinger MySQL Migration Dump",
    `-- Generated at: ${new Date().toISOString()}`,
    "SET NAMES utf8mb4;",
    "SET time_zone = '+00:00';",
    "SET sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';",
    "SET FOREIGN_KEY_CHECKS = 0;",
    "",
    "CREATE TABLE IF NOT EXISTS `banglakhata_schema_migrations` (",
    "  `version` VARCHAR(255) NOT NULL,",
    "  `checksum` VARCHAR(64) NOT NULL,",
    "  `applied_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),",
    "  PRIMARY KEY (`version`)",
    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
    "",
  );

  for (const migration of migrations) {
    chunks.push(
      `-- Schema migration: ${migration.version}`,
      migration.sql.trim(),
      `INSERT INTO \`banglakhata_schema_migrations\` (\`version\`, \`checksum\`) VALUES (${mysql.escape(migration.version)}, ${mysql.escape(migration.checksum)}) ON DUPLICATE KEY UPDATE \`checksum\` = VALUES(\`checksum\`);`,
      "",
    );
  }

  for (const table of MIGRATION_TABLES) {
    if (!pgTables.has(table.name)) {
      tableCounts.push({ name: table.name, sourceCount: 0, note: "absent_in_source" });
      continue;
    }

    const pgCols = await getPgTableColumns(pgClient, table.name);
    const selectableCols = table.columns.filter((c) => pgCols.has(c));
    const selectSql = `SELECT ${selectableCols.map((c) => `"${c}"`).join(", ")} FROM public."${table.name}"`;
    const { rows } = await pgClient.query(selectSql);
    tableCounts.push({ name: table.name, sourceCount: rows.length });

    if (rows.length === 0) continue;

    chunks.push(`-- Data for table \`${table.name}\` (${rows.length} rows)`);
    const colsSql = table.columns.map((c) => `\`${c}\``).join(", ");
    const pkSet = new Set(table.pk);
    const updateCols = table.columns.filter((c) => !pkSet.has(c));
    const updateSql =
      updateCols.length > 0
        ? updateCols.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(", ")
        : `\`${table.pk[0]}\` = VALUES(\`${table.pk[0]}\`)`;

    for (let i = 0; i < rows.length; i += batchSize) {
      const slice = rows.slice(i, i + batchSize);
      const valueTuples = slice.map((rawRow) => {
        const transformed = table.transformRow ? table.transformRow(rawRow) : rawRow;
        const literals = table.columns.map((col) => {
          if (table.deferredSelfReference === col) {
            if (transformed[col] != null) {
              deferredUpdates.push({
                table: table.name,
                id: transformed.id,
                column: col,
                value: transformed[col],
              });
            }
            return "NULL";
          }
          return formatSqlLiteral(normalizeMysqlValue(table, col, transformed[col]));
        });
        return `(${literals.join(", ")})`;
      });
      chunks.push(
        `INSERT INTO \`${table.name}\` (${colsSql}) VALUES\n${valueTuples.join(",\n")}\nON DUPLICATE KEY UPDATE ${updateSql};`,
      );
    }
    chunks.push("");
  }

  if (deferredUpdates.length > 0) {
    chunks.push(`-- Deferred self-referencing foreign keys (${deferredUpdates.length} rows)`);
    for (const upd of deferredUpdates) {
      chunks.push(
        `UPDATE \`${upd.table}\` SET \`${upd.column}\` = ${formatSqlLiteral(upd.value)} WHERE \`id\` = ${formatSqlLiteral(upd.id)};`,
      );
    }
    chunks.push("");
  }

  chunks.push("SET FOREIGN_KEY_CHECKS = 1;", "");

  return {
    sql: chunks.join("\n"),
    report: {
      mode: "export-sql",
      tables: tableCounts,
      sourceBalances,
      deferredUpdatesCount: deferredUpdates.length,
    },
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const exportIdx = argv.indexOf("--export-sql");
  const exportPath = exportIdx >= 0 ? argv[exportIdx + 1] : null;
  const apply = args.has("--apply");

  if (exportIdx >= 0 && !exportPath) {
    throw new Error("--export-sql requires an output file path.");
  }
  if (apply && process.env.MIGRATE_DATA_CONFIRM !== "apply") {
    throw new Error(
      "Refusing to write to Hostinger MySQL without MIGRATE_DATA_CONFIRM=apply. Run without --apply for a read-only dry-run.",
    );
  }

  const pgUrl =
    process.env.SUPABASE_SOURCE_DATABASE_URL?.trim() ||
    process.env.HOSTINGER_DATABASE_URL?.trim();
  if (!pgUrl) {
    throw new Error("SUPABASE_SOURCE_DATABASE_URL or HOSTINGER_DATABASE_URL is required.");
  }

  const pgClient = new pg.Client({
    connectionString: pgUrl,
    ssl: pgUrl.includes("localhost") || pgUrl.includes("127.0.0.1")
      ? false
      : { rejectUnauthorized: false },
  });
  await pgClient.connect();

  let mysqlConn = null;
  try {
    if (exportPath) {
      const { sql, report } = await exportSupabaseToMysqlSql({ pgClient });
      const resolvedPath = path.resolve(process.cwd(), exportPath);
      await mkdir(path.dirname(resolvedPath), { recursive: true });
      await writeFile(resolvedPath, sql, "utf8");
      console.log(JSON.stringify({ ...report, outputPath: resolvedPath, bytes: Buffer.byteLength(sql, "utf8") }, null, 2));
      return;
    }

    const mysqlUrl =
      process.env.HOSTINGER_MYSQL_URL?.trim() || process.env.MYSQL_DATABASE_URL?.trim();
    if (apply && !mysqlUrl) {
      throw new Error("HOSTINGER_MYSQL_URL (or MYSQL_DATABASE_URL) is required for --apply.");
    }

    if (mysqlUrl) {
      mysqlConn = await mysql.createConnection({
        uri: mysqlUrl,
        multipleStatements: true,
        timezone: "Z",
        connectTimeout: 15_000,
      });
    }

    const report = await runSupabaseToMysqlMigration({
      pgClient,
      mysqlConn,
      apply,
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.mismatches.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await pgClient.end().catch(() => {});
    await mysqlConn?.end().catch(() => {});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("Supabase -> Hostinger MySQL migration failed:", err.message);
    process.exit(1);
  });
}
