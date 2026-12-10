import { index, int, mysqlTable, varchar, datetime, uniqueIndex } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { appUsersTable } from "./appUsers";
import { businessesTable } from "./businesses";

export const notificationsTable = mysqlTable(
  "notifications",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    businessId: varchar("business_id", { length: 36 })
      .notNull()
      .references(() => businessesTable.id, { onDelete: "cascade" }),
    recipientUserId: varchar("recipient_user_id", { length: 36 })
      .notNull()
      .references(() => appUsersTable.id, { onDelete: "cascade" }),
    actorUserId: varchar("actor_user_id", { length: 36 }).references(() => appUsersTable.id, { onDelete: "set null" }),
    actorName: varchar("actor_name", { length: 255 }).notNull(),
    partyId: varchar("party_id", { length: 36 }),
    partyName: varchar("party_name", { length: 255 }),
    entryId: varchar("entry_id", { length: 36 }),
    entryCount: int("entry_count").notNull().default(1),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
    readAt: datetime("read_at", { mode: "date", fsp: 3 }),
  },
  (table) => [
    index("notifications_recipient_business_created_idx").on(
      table.recipientUserId,
      table.businessId,
      table.createdAt,
    ),
  ],
);

export const ownerPushTokensTable = mysqlTable(
  "owner_push_tokens",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => appUsersTable.id, { onDelete: "cascade" }),
    token: varchar("token", { length: 255 }).notNull(),
    platform: varchar("platform", { length: 64 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex("owner_push_tokens_token_unique").on(table.token),
    index("owner_push_tokens_user_id_idx").on(table.userId),
  ],
);

export type Notification = typeof notificationsTable.$inferSelect;
export type OwnerPushToken = typeof ownerPushTokensTable.$inferSelect;
