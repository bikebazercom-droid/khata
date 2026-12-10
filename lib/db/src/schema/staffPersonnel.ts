import {
  mysqlTable,
  varchar,
  int,
  datetime,
} from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { businessesTable } from "./businesses";

/**
 * Staff members in the circular duty queue.
 * Completely isolated from the customer ledger / financial tables.
 */
export const staffPersonnelTable = mysqlTable("staff_personnel", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  /** Tenant isolation — same business_id scheme as all other tables. */
  businessId: varchar("business_id", { length: 36 })
    .notNull()
    .references(() => businessesTable.id),
  name: varchar("name", { length: 255 }).notNull(),
  /**
   * Circular queue position. Lower = closer to the front.
   * When a staff member is deployed they are reassigned to MAX + 1,
   * effectively moving them to the absolute back of the queue.
   */
  queueOrder: int("queue_order").notNull().default(0),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const insertStaffPersonnelSchema = createInsertSchema(
  staffPersonnelTable,
).omit({ id: true, createdAt: true });

export type InsertStaffPersonnel = z.infer<typeof insertStaffPersonnelSchema>;
export type StaffPersonnel = typeof staffPersonnelTable.$inferSelect;
