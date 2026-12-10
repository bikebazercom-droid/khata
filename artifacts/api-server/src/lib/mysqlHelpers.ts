import { createHash } from "node:crypto";
import { drizzle } from "drizzle-orm/mysql2";
import * as schema from "@workspace/db/schema";
import { db, pool } from "@workspace/db";

export type MysqlTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function isDuplicateKeyError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (
      candidate.code === "ER_DUP_ENTRY" ||
      candidate.errno === 1062 ||
      candidate.code === "23505"
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/**
 * Serializes concurrent transactions on the same logical key using MySQL's
 * connection-scoped GET_LOCK / RELEASE_LOCK.
 *
 * Acquires the lock on a dedicated pool connection BEFORE starting the
 * transaction, verifies acquisition (`acquired === 1`), runs the transaction
 * (including COMMIT or ROLLBACK) on that same connection, and only releases
 * the lock in `finally` AFTER the transaction has finished. This preserves
 * PostgreSQL `pg_advisory_xact_lock` visibility guarantees across waiters.
 */
export async function withLockedMysqlTransaction<T>(
  lockKey: string,
  fn: (tx: MysqlTransaction) => Promise<T>,
  timeoutSeconds = 10,
): Promise<T> {
  const name = `bk_${createHash("sha256").update(lockKey).digest("hex").slice(0, 56)}`;
  const connection = await pool.getConnection();
  let lockAcquired = false;

  try {
    const [rows] = await connection.query("SELECT GET_LOCK(?, ?) AS acquired", [
      name,
      timeoutSeconds,
    ]);
    const acquired = Number(
      (rows as Array<{ acquired?: unknown }>)?.[0]?.acquired ?? 0,
    );
    if (acquired !== 1) {
      throw new Error(`Could not acquire MySQL advisory lock for ${lockKey}`);
    }
    lockAcquired = true;

    const connDb = drizzle(connection, { schema, mode: "default" });
    return await connDb.transaction((tx) =>
      fn(tx as unknown as MysqlTransaction),
    );
  } finally {
    if (lockAcquired) {
      await connection.query("SELECT RELEASE_LOCK(?)", [name]).catch(() => {});
    }
    connection.release();
  }
}
