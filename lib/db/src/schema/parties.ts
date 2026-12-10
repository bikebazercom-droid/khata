import {
  mysqlTable,
  varchar,
  decimal,
  datetime,
  mysqlEnum,
  index,
} from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { businessesTable } from "./businesses";

export const partyRoleEnum = mysqlEnum("role", ["CUSTOMER", "SUPPLIER"]);
export const balanceTypeEnum = mysqlEnum("balance_type", [
  "YOU_WILL_GIVE",
  "YOU_WILL_GET",
]);

export const partiesTable = mysqlTable(
  "parties",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    /** Which business this party belongs to. Null for legacy rows that pre-date multi-tenancy. */
    businessId: varchar("business_id", { length: 36 }).references(() => businessesTable.id),
    name: varchar("name", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 64 }).notNull().default(""),
    role: mysqlEnum("role", ["CUSTOMER", "SUPPLIER"]).notNull(),
    currentBalance: decimal("current_balance", { precision: 20, scale: 2 })
      .notNull()
      .default("0.00"),
    balanceType: mysqlEnum("balance_type", ["YOU_WILL_GIVE", "YOU_WILL_GET"]).notNull().default("YOU_WILL_GET"),
    dueDate: varchar("due_date", { length: 10 }),
    lastTransactionAt: datetime("last_transaction_at", { mode: "date", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    index("parties_business_recent_activity_idx").on(
      table.businessId,
      table.lastTransactionAt,
      table.createdAt,
    ),
  ],
);

export const insertPartySchema = createInsertSchema(partiesTable).omit({
  id: true,
  currentBalance: true,
  balanceType: true,
  lastTransactionAt: true,
  createdAt: true,
});
export type InsertParty = z.infer<typeof insertPartySchema>;
export type Party = typeof partiesTable.$inferSelect;
