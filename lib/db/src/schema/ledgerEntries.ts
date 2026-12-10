import {
  mysqlTable,
  index,
  text,
  varchar,
  decimal,
  datetime,
  mysqlEnum,
  boolean,
  type AnyMySqlColumn,
} from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { partiesTable } from "./parties";

export const ledgerEntryTypeEnum = mysqlEnum("type", [
  "YOU_GAVE",
  "YOU_GOT",
]);

export const ledgerEntriesTable = mysqlTable(
  "ledger_entries",
  {
    id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
    partyId: varchar("party_id", { length: 36 })
      .notNull()
      .references(() => partiesTable.id, { onDelete: "cascade" }),
    createdByUserId: varchar("created_by_user_id", { length: 36 }),
    type: mysqlEnum("type", ["YOU_GAVE", "YOU_GOT"]).notNull(),
    amount: decimal("amount", { precision: 20, scale: 2 }).notNull(),
    description: text("description").notNull().$defaultFn(() => ""),
    billReference: varchar("bill_reference", { length: 255 }),
    billImage: text("bill_image"),
    dueDate: varchar("due_date", { length: 10 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 })
      .notNull()
      .$defaultFn(() => new Date()),
    // Cross-customer transfer / adjustment fields
    isTransfer: boolean("is_transfer").notNull().default(false),
    transferPartyId: varchar("transfer_party_id", { length: 36 }).references(
      () => partiesTable.id,
      { onDelete: "set null" },
    ),
    linkedEntryId: varchar("linked_entry_id", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerEntriesTable.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("ledger_entries_party_created_idx").on(table.partyId, table.createdAt),
    index("ledger_entries_transfer_party_idx").on(table.transferPartyId),
    index("ledger_entries_linked_entry_idx").on(table.linkedEntryId),
  ],
);

export const insertLedgerEntrySchema = createInsertSchema(
  ledgerEntriesTable,
).omit({
  id: true,
  createdAt: true,
});
export type InsertLedgerEntry = z.infer<typeof insertLedgerEntrySchema>;
export type LedgerEntry = typeof ledgerEntriesTable.$inferSelect;
