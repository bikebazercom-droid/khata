import { mysqlTable, varchar, datetime, primaryKey } from "drizzle-orm/mysql-core";
import { businessesTable } from "./businesses";
import { appUsersTable } from "./appUsers";

/**
 * Many-to-many: one user may own multiple businesses.
 * Populated automatically by JIT provisioning in requireAuth.ts.
 */
export const userBusinessesTable = mysqlTable(
  "user_businesses",
  {
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => appUsersTable.id, { onDelete: "cascade" }),
    businessId: varchar("business_id", { length: 36 })
      .notNull()
      .references(() => businessesTable.id, { onDelete: "cascade" }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.userId, t.businessId] })],
);

export type UserBusiness = typeof userBusinessesTable.$inferSelect;
