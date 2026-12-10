import { mysqlTable, varchar, datetime, json, mysqlEnum, primaryKey, uniqueIndex } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { businessesTable } from "./businesses";
import { appUsersTable } from "./appUsers";
import { partiesTable } from "./parties";

export const workerInviteStatusEnum = mysqlEnum("status", ["pending", "claimed", "revoked"]);

export const workerInvitesTable = mysqlTable("worker_invites", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  businessId: varchar("business_id", { length: 36 }).notNull().references(() => businessesTable.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 64 }),
  /**
   * Populated only while status === "pending" (normalized lowercase email / phone).
   * MySQL UNIQUE indexes permit multiple NULLs, preserving PostgreSQL's partial-unique
   * guarantee that at most one pending invite exists per verified identity globally.
   */
  pendingEmail: varchar("pending_email", { length: 255 }),
  pendingPhone: varchar("pending_phone", { length: 64 }),
  partyIds: json("party_ids").$type<string[]>().notNull().$defaultFn(() => []),
  adjustmentPartyIds: json("adjustment_party_ids").$type<string[]>().notNull().$defaultFn(() => []),
  status: mysqlEnum("status", ["pending", "claimed", "revoked"]).notNull().default("pending"),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
  claimedAt: datetime("claimed_at", { mode: "date", fsp: 3 }),
  claimedUserId: varchar("claimed_user_id", { length: 36 }).references(() => appUsersTable.id, { onDelete: "set null" }),
}, (t) => [
  uniqueIndex("worker_invites_pending_email_unique").on(t.pendingEmail),
  uniqueIndex("worker_invites_pending_phone_unique").on(t.pendingPhone),
]);

export const workerPartyAssignmentsTable = mysqlTable("worker_party_assignments", {
  userId: varchar("user_id", { length: 36 }).notNull().references(() => appUsersTable.id, { onDelete: "cascade" }),
  partyId: varchar("party_id", { length: 36 }).notNull().references(() => partiesTable.id, { onDelete: "cascade" }),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
}, (t) => [primaryKey({ columns: [t.userId, t.partyId] })]);
