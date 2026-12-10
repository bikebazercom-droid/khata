import {
  index,
  int,
  mysqlTable,
  primaryKey,
  varchar,
  datetime,
} from "drizzle-orm/mysql-core";

export const otpRateLimitCountersTable = mysqlTable(
  "otp_rate_limit_counters",
  {
    scope: varchar("scope", { length: 64 }).notNull(),
    keyHash: varchar("key_hash", { length: 128 }).notNull(),
    totalHits: int("total_hits").notNull(),
    resetAt: datetime("reset_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.scope, table.keyHash] }),
    index("otp_rate_limit_counters_reset_at_idx").on(table.resetAt),
  ],
);

export type OtpRateLimitCounter = typeof otpRateLimitCountersTable.$inferSelect;
