import { mysqlTable, varchar, text, datetime, mysqlEnum, int, primaryKey, json } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { businessesTable } from "./businesses";

export const userRoleEnum = mysqlEnum("role", ["owner", "staff"]);
export const loginSourceEnum = mysqlEnum("login_source", ["play_store", "app_store", "web"]);
export const userStatusEnum = mysqlEnum("status", ["active", "suspended"]);

export const appUsersTable = mysqlTable("app_users", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  /** Historical imported identity ID; retained in the existing column, never used for authentication. */
  legacyIdentityId: varchar("clerk_user_id", { length: 255 }).unique(),
  /** Firebase Auth UID linked after a verified Google sign-in. */
  firebaseUid: varchar("firebase_uid", { length: 255 }).unique(),
  /** Google subject linked after a verified Google Identity Services sign-in. */
  googleSub: varchar("google_sub", { length: 255 }).unique(),
  /** Supabase Auth UID linked after a verified Google sign-in. */
  supabaseUid: varchar("supabase_uid", { length: 255 }).unique(),
  /** Set when signed in via custom phone OTP. Null for Google-only users. */
  phone: varchar("phone", { length: 191 }).unique(),
  /** Set only from the verified email claim returned by the active identity provider. */
  verifiedEmail: varchar("verified_email", { length: 255 }),
  /** Per-user interface language; null until the user explicitly chooses one. */
  language: varchar("language", { length: 32 }),
  /** Incremented at phone logout to invalidate all previously issued JWTs. */
  phoneSessionVersion: int("phone_session_version").notNull().default(0),
  businessId: varchar("business_id", { length: 36 })
    .notNull()
    .references(() => businessesTable.id),
  role: mysqlEnum("role", ["owner", "staff"]).notNull().default("owner"),
  displayName: varchar("display_name", { length: 255 }),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
  /** Which client platform the user registered from */
  loginSource: mysqlEnum("login_source", ["play_store", "app_store", "web"]).default("web"),
  /** Device description e.g. "Samsung Galaxy S24" */
  deviceMeta: text("device_meta").$defaultFn(() => ""),
  /** Last successful login timestamp */
  lastLogin: datetime("last_login", { mode: "date", fsp: 3 }),
  /** Last explicit sign-out recorded by an authenticated client. */
  lastLogout: datetime("last_logout", { mode: "date", fsp: 3 }),
  /** Admin-managed status; suspended users cannot sign in */
  status: mysqlEnum("status", ["active", "suspended"]).notNull().default("active"),
  /** Removed staff retain their identity and audit attribution, but no access. */
  workerAccessDeletedAt: datetime("worker_access_deleted_at", { mode: "date", fsp: 3 }),
  adjustmentPartyIds: json("adjustment_party_ids").$type<string[]>().notNull().$defaultFn(() => []),
});

/** Records identity-provider sessions already counted as successful logins. */
export const appUserLoginSessionsTable = mysqlTable("app_user_login_sessions", {
  userId: varchar("user_id", { length: 36 }).notNull().references(() => appUsersTable.id, { onDelete: "cascade" }),
  sessionId: varchar("session_id", { length: 191 }).notNull(),
  /** Reject unexpired identity-provider sessions after an explicit sign-out. */
  revokedAt: datetime("revoked_at", { mode: "date", fsp: 3 }),
}, (table) => [primaryKey({ columns: [table.userId, table.sessionId] })]);

export type AppUser = typeof appUsersTable.$inferSelect;
export type InsertAppUser = typeof appUsersTable.$inferInsert;
