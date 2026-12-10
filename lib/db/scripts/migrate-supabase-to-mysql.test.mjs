import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUpsertSql,
  exportSupabaseToMysqlSql,
  formatSqlLiteral,
  MIGRATION_TABLES,
  normalizeDateOnly,
  normalizeMysqlValue,
  runSupabaseToMysqlMigration,
} from "./migrate-supabase-to-mysql.mjs";

test("normalizes date-only values, booleans, and JSON columns for MySQL", () => {
  assert.equal(normalizeDateOnly(new Date("2026-12-10T00:00:00.000Z")), "2026-12-10");
  assert.equal(normalizeDateOnly("2026-12-10"), "2026-12-10");
  assert.equal(normalizeDateOnly(null), null);

  const ledgerTable = MIGRATION_TABLES.find((t) => t.name === "ledger_entries");
  assert.equal(normalizeMysqlValue(ledgerTable, "is_transfer", true), 1);
  assert.equal(normalizeMysqlValue(ledgerTable, "is_transfer", false), 0);

  const usersTable = MIGRATION_TABLES.find((t) => t.name === "app_users");
  assert.equal(normalizeMysqlValue(usersTable, "adjustment_party_ids", ["p1", "p2"]), '["p1","p2"]');
  assert.equal(normalizeMysqlValue(usersTable, "adjustment_party_ids", null), "[]");
});

test("derives pending_email and pending_phone for worker_invites based on status", () => {
  const invitesTable = MIGRATION_TABLES.find((t) => t.name === "worker_invites");
  const pending = invitesTable.transformRow({
    status: "pending",
    email: "staff@example.com",
    phone: "+8801712345678",
  });
  assert.equal(pending.pending_email, "staff@example.com");
  assert.equal(pending.pending_phone, "+8801712345678");

  const claimed = invitesTable.transformRow({
    status: "claimed",
    email: "staff@example.com",
    phone: "+8801712345678",
  });
  assert.equal(claimed.pending_email, null);
  assert.equal(claimed.pending_phone, null);
});

test("builds idempotent ON DUPLICATE KEY UPDATE statements", () => {
  const businesses = MIGRATION_TABLES.find((t) => t.name === "businesses");
  const sql = buildUpsertSql(businesses, 2);
  assert.match(sql, /^INSERT INTO `businesses` \(`id`, `name`, `created_at`\) VALUES \(\?, \?, \?\), \(\?, \?, \?\) ON DUPLICATE KEY UPDATE `name` = VALUES\(`name`\), `created_at` = VALUES\(`created_at`\)$/);
});

test("transfers tables in FK order, defers linked_entry_id updates, and verifies row counts and balances", async () => {
  const executedMysqlQueries = [];
  const pgData = {
    businesses: [{ id: "biz-1", name: "আমার দোকান", created_at: new Date("2026-01-01T00:00:00Z") }],
    parties: [
      {
        id: "party-1",
        business_id: "biz-1",
        name: "রহিম",
        phone: "01711111111",
        role: "CUSTOMER",
        current_balance: "500.00",
        balance_type: "YOU_WILL_GET",
        due_date: "2026-12-31",
        last_transaction_at: new Date("2026-01-02T00:00:00Z"),
        created_at: new Date("2026-01-01T00:00:00Z"),
      },
    ],
    ledger_entries: [
      {
        id: "entry-1",
        party_id: "party-1",
        created_by_user_id: null,
        type: "YOU_GAVE",
        amount: "500.00",
        description: "বাকি",
        bill_reference: null,
        bill_image: null,
        due_date: null,
        created_at: new Date("2026-01-02T00:00:00Z"),
        is_transfer: true,
        transfer_party_id: "party-1",
        linked_entry_id: "entry-2",
      },
      {
        id: "entry-2",
        party_id: "party-1",
        created_by_user_id: null,
        type: "YOU_GOT",
        amount: "0.00",
        description: "কাউন্টার",
        bill_reference: null,
        bill_image: null,
        due_date: null,
        created_at: new Date("2026-01-02T00:00:00Z"),
        is_transfer: true,
        transfer_party_id: "party-1",
        linked_entry_id: "entry-1",
      },
    ],
  };

  const pgClient = {
    async query(sql, params = []) {
      const s = sql.trim();
      if (s.startsWith("SELECT table_name FROM information_schema.tables")) {
        return { rows: Object.keys(pgData).map((table_name) => ({ table_name })) };
      }
      if (s.startsWith("SELECT column_name FROM information_schema.columns")) {
        const tbl = params[0];
        const cols = Object.keys(pgData[tbl][0] ?? {});
        return { rows: cols.map((column_name) => ({ column_name })) };
      }
      if (s.includes("FROM public.parties") && s.includes("GROUP BY balance_type")) {
        return { rows: [{ balance_type: "YOU_WILL_GET", cnt: 1, total: "500.00" }] };
      }
      if (s.includes("net_signed")) {
        return { rows: [{ net_signed: "500.00" }] };
      }
      if (s.includes("FROM public.ledger_entries") && s.includes("GROUP BY type")) {
        return {
          rows: [
            { type: "YOU_GAVE", cnt: 1, total: "500.00" },
            { type: "YOU_GOT", cnt: 1, total: "0.00" },
          ],
        };
      }
      const match = /FROM public\."([a-z_]+)"/.exec(s);
      if (match) {
        return { rows: pgData[match[1]] ?? [] };
      }
      throw new Error(`Unexpected PG query: ${s}`);
    },
  };

  const mysqlConn = {
    async beginTransaction() { executedMysqlQueries.push("BEGIN"); },
    async commit() { executedMysqlQueries.push("COMMIT"); },
    async rollback() { executedMysqlQueries.push("ROLLBACK"); },
    async query(sql, params = []) {
      const s = sql.trim();
      if (s.startsWith("SELECT GET_LOCK")) return [[{ acquired: 1 }]];
      if (s.startsWith("SELECT RELEASE_LOCK")) return [[{ released: 1 }]];
      if (s.startsWith("CREATE TABLE IF NOT EXISTS")) return [[]];
      if (s.startsWith("SELECT version, checksum")) return [[]];
      if (s.startsWith("INSERT INTO `banglakhata_schema_migrations`")) return [{ affectedRows: 1 }];
      if (s.startsWith("SELECT COUNT(*) AS cnt FROM `")) {
        const tbl = /FROM `([a-z_]+)`/.exec(s)[1];
        return [[{ cnt: pgData[tbl]?.length ?? 0 }]];
      }
      if (s.includes("FROM `parties`") && s.includes("GROUP BY balance_type")) {
        return [[{ balance_type: "YOU_WILL_GET", cnt: 1, total: "500.00" }]];
      }
      if (s.includes("net_signed")) {
        return [[{ net_signed: "500.00" }]];
      }
      if (s.includes("FROM `ledger_entries`") && s.includes("GROUP BY type")) {
        return [[
          { type: "YOU_GAVE", cnt: 1, total: "500.00" },
          { type: "YOU_GOT", cnt: 1, total: "0.00" },
        ]];
      }
      executedMysqlQueries.push({ sql: s, params });
      return [[]];
    },
  };

  const report = await runSupabaseToMysqlMigration({
    pgClient,
    mysqlConn,
    apply: true,
  });

  assert.equal(report.mode, "apply");
  assert.deepEqual(report.mismatches, []);
  assert.equal(report.sourceBalances.partiesNetSigned, "500.00");
  assert.equal(report.targetBalances.partiesNetSigned, "500.00");

  // Verify deferred UPDATE for self-referencing linked_entry_id ran before COMMIT
  const updateCalls = executedMysqlQueries.filter(
    (q) => typeof q === "object" && q.sql.startsWith("UPDATE `ledger_entries` SET `linked_entry_id`"),
  );
  assert.equal(updateCalls.length, 2);
  assert.equal(executedMysqlQueries.at(-1), "COMMIT");
});

test("exports phpMyAdmin-compatible SQL with schema, UTF-8 Bengali data, and deferred updates", async () => {
  assert.equal(formatSqlLiteral(new Date("2026-12-10T08:15:30.123Z")), "'2026-12-10 08:15:30.123'");
  assert.equal(formatSqlLiteral(null), "NULL");

  const pgData = {
    businesses: [{ id: "biz-1", name: "রহিম'স দোকান", created_at: new Date("2026-01-01T00:00:00Z") }],
    ledger_entries: [
      {
        id: "entry-1",
        party_id: "party-1",
        created_by_user_id: null,
        type: "YOU_GAVE",
        amount: "100.00",
        description: "বাকি",
        bill_reference: null,
        bill_image: null,
        due_date: null,
        created_at: new Date("2026-01-02T00:00:00Z"),
        is_transfer: true,
        transfer_party_id: "party-2",
        linked_entry_id: "entry-2",
      },
    ],
  };

  const pgClient = {
    async query(sql, params = []) {
      const s = sql.trim();
      if (s.startsWith("SELECT table_name FROM information_schema.tables")) {
        return { rows: Object.keys(pgData).map((table_name) => ({ table_name })) };
      }
      if (s.startsWith("SELECT column_name FROM information_schema.columns")) {
        const cols = Object.keys(pgData[params[0]][0] ?? {});
        return { rows: cols.map((column_name) => ({ column_name })) };
      }
      if (s.includes("FROM public.ledger_entries") && s.includes("GROUP BY type")) {
        return { rows: [{ type: "YOU_GAVE", cnt: 1, total: "100.00" }] };
      }
      const match = /FROM public\."([a-z_]+)"/.exec(s);
      if (match) return { rows: pgData[match[1]] ?? [] };
      return { rows: [] };
    },
  };

  const { sql, report } = await exportSupabaseToMysqlSql({ pgClient });
  assert.equal(report.mode, "export-sql");
  assert.equal(report.deferredUpdatesCount, 1);
  assert.match(sql, /SET NAMES utf8mb4;/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS `banglakhata_schema_migrations`/);
  assert.match(sql, /20261210_000001_initial_mysql_schema\.sql/);
  assert.match(sql, /রহিম\\'স দোকান/);
  assert.match(sql, /UPDATE `ledger_entries` SET `linked_entry_id` = 'entry-2' WHERE `id` = 'entry-1';/);
  assert.match(sql, /SET FOREIGN_KEY_CHECKS = 1;/);
});
