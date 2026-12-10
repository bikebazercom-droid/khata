import { mysqlTable, varchar, datetime } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";

export const staffDestinationsTable = mysqlTable("staff_destinations", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  businessId: varchar("business_id", { length: 36 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
});
