import { mysqlTable, varchar, datetime, boolean, index } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";

export const otpCodesTable = mysqlTable("otp_codes", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  phone: varchar("phone", { length: 64 }).notNull(),
  code: varchar("code", { length: 128 }).notNull(),
  verified: boolean("verified").notNull().default(false),
  expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
}, (t) => [
  index("otp_codes_phone_created_idx").on(t.phone, t.createdAt),
]);

export type OtpCode = typeof otpCodesTable.$inferSelect;
