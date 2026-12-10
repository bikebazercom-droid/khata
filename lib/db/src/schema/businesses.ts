import { mysqlTable, varchar, datetime } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const businessesTable = mysqlTable("businesses", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  name: varchar("name", { length: 255 }).notNull().default("আমার খাতা"),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
});

export const insertBusinessSchema = createInsertSchema(businessesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertBusiness = z.infer<typeof insertBusinessSchema>;
export type Business = typeof businessesTable.$inferSelect;
