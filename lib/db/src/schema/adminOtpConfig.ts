import { mysqlTable, varchar, int, datetime, boolean } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";

export const adminOtpConfigTable = mysqlTable("admin_otp_config", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  gatewayUrl: varchar("gateway_url", { length: 512 }).notNull().default(""),
  apiKey: varchar("api_key", { length: 512 }).notNull().default(""),
  remainingBalance: int("remaining_balance").notNull().default(0),
  updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }),
  enabled: boolean("enabled").notNull().default(true),
  sender: varchar("sender", { length: 128 }).notNull().default(""),
});

export type AdminOtpConfig = typeof adminOtpConfigTable.$inferSelect;
export type InsertAdminOtpConfig = typeof adminOtpConfigTable.$inferInsert;
