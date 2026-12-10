import { mysqlTable, varchar, text, datetime, index, primaryKey, uniqueIndex } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { appUsersTable } from "./appUsers";

/** Bounded authentication audit. Only successful NEW sessions, never token refresh. */
export const userLoginEventsTable = mysqlTable("user_login_events", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  userId: varchar("user_id", { length: 36 }).notNull().references(() => appUsersTable.id, { onDelete: "cascade" }),
  occurredAt: datetime("occurred_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
  /** Null when no verified client-IP trust policy is configured. */
  ip: varchar("ip", { length: 64 }),
  device: text("device").notNull(),
  authMethod: varchar("auth_method", { length: 64 }).notNull(),
  source: varchar("source", { length: 64 }).notNull(),
}, (table) => [
  index("user_login_events_user_time_idx").on(table.userId, table.occurredAt),
  index("user_login_events_time_idx").on(table.occurredAt),
]);

/** Only a foreground client can refresh this timestamp. */
export const userPresenceTable = mysqlTable("user_presence", {
  userId: varchar("user_id", { length: 36 }).notNull().references(() => appUsersTable.id, { onDelete: "cascade" }),
  sessionId: varchar("session_id", { length: 191 }).notNull(),
  lastSeenAt: datetime("last_seen_at", { mode: "date", fsp: 3 }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.sessionId] }),
  index("user_presence_last_seen_idx").on(table.lastSeenAt),
]);

export const blockedIpsTable = mysqlTable("blocked_ips", {
  ip: varchar("ip", { length: 64 }).primaryKey(),
  reason: text("reason"),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
});

/** Admin-approved identities may create new accounts, but still must verify ownership. */
export const preapprovedLoginsTable = mysqlTable("preapproved_logins", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  kind: varchar("kind", { length: 32 }).notNull(),
  identifier: varchar("identifier", { length: 191 }).notNull(),
  note: text("note"),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex("preapproved_logins_kind_identifier_idx").on(table.kind, table.identifier),
]);

/** Failed sign-in steps; never stores OTPs, tokens, or provider response bodies. */
export const userLoginAttemptsTable = mysqlTable("user_login_attempts", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  identifier: varchar("identifier", { length: 191 }).notNull(),
  authMethod: varchar("auth_method", { length: 64 }).notNull(),
  stage: varchar("stage", { length: 64 }).notNull(),
  errorCode: varchar("error_code", { length: 128 }).notNull(),
  ip: varchar("ip", { length: 64 }),
  device: text("device").notNull(),
  occurredAt: datetime("occurred_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
}, (table) => [
  index("user_login_attempts_time_idx").on(table.occurredAt),
  index("user_login_attempts_identifier_time_idx").on(table.identifier, table.occurredAt),
]);
