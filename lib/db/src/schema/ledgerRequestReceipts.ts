import { mysqlTable, varchar, datetime, uniqueIndex, json } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { businessesTable } from "./businesses";

// Deliberately no FK to the ledger entry: deletion must not erase the receipt,
// or a delayed offline retry could recreate an already-deleted transaction.
export const ledgerRequestReceiptsTable = mysqlTable("ledger_request_receipts", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  businessId: varchar("business_id", { length: 36 }).notNull().references(() => businessesTable.id, { onDelete: "cascade" }),
  actorId: varchar("actor_id", { length: 128 }).notNull(),
  clientRequestId: varchar("client_request_id", { length: 36 }).notNull(),
  fingerprint: varchar("fingerprint", { length: 128 }).notNull(),
  sourceEntry: json("source_entry").notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex("ledger_request_actor_business_unique").on(table.businessId, table.actorId, table.clientRequestId),
]);
