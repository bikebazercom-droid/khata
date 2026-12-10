import { mysqlTable, varchar, decimal } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { businessesTable } from "./businesses";

export const businessSettingsTable = mysqlTable("business_settings", {
  id: varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  /** Which business these settings belong to. Null for legacy rows created before multi-tenancy. */
  businessId: varchar("business_id", { length: 36 })
    .references(() => businessesTable.id)
    .unique(),
  storeName: varchar("store_name", { length: 255 }).notNull().default("আমার খাতা"),
  language: varchar("language", { length: 64 }).notNull().default("English"),
  onlineCollectionBalance: decimal("online_collection_balance", {
    precision: 20,
    scale: 2,
  })
    .notNull()
    .default("0.00"),
});

export const insertBusinessSettingsSchema = createInsertSchema(
  businessSettingsTable,
).omit({ id: true });
export type InsertBusinessSettings = z.infer<
  typeof insertBusinessSettingsSchema
>;
export type BusinessSettings = typeof businessSettingsTable.$inferSelect;
