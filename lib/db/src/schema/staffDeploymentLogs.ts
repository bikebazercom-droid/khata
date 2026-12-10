import {
  mysqlTable,
  varchar,
  datetime,
} from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { businessesTable } from "./businesses";

/**
 * Immutable audit log of every staff deployment action.
 * staffName is stored as a snapshot so history is preserved
 * even if the staff member is later removed from the personnel table.
 */
export const staffDeploymentLogsTable = mysqlTable("staff_deployment_logs", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  businessId: varchar("business_id", { length: 36 })
    .notNull()
    .references(() => businessesTable.id),
  /** Nullable — staff member may be deleted but log must survive. */
  staffId: varchar("staff_id", { length: 36 }),
  /** Snapshot of name at time of deployment. */
  staffName: varchar("staff_name", { length: 255 }).notNull(),
  destination: varchar("destination", { length: 255 }).notNull(),
  deployedAt: datetime("deployed_at", { mode: "date", fsp: 3 })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const insertStaffDeploymentLogSchema = createInsertSchema(
  staffDeploymentLogsTable,
).omit({ id: true, deployedAt: true });

export type InsertStaffDeploymentLog = z.infer<
  typeof insertStaffDeploymentLogSchema
>;
export type StaffDeploymentLog = typeof staffDeploymentLogsTable.$inferSelect;
