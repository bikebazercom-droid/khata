import { mysqlTable, varchar, datetime } from "drizzle-orm/mysql-core";
import { randomUUID } from "node:crypto";

/**
 * Global singleton table (at most one row) storing public download and report
 * branding configuration. Existing store-link columns remain for compatibility.
 */
export const downloadConfigsTable = mysqlTable("download_configs", {
  id:              varchar("id", { length: 36 }).primaryKey().$defaultFn(() => randomUUID()),
  androidStoreUrl: varchar("android_store_url", { length: 512 }).notNull().default(""),
  androidApkUrl:   varchar("android_apk_url", { length: 512 }).notNull().default(""),
  iosStoreUrl:     varchar("ios_store_url", { length: 512 }).notNull().default(""),
  websiteUrl:      varchar("website_url", { length: 512 }).notNull().default(""),
  supportPhone:    varchar("support_phone", { length: 64 }).notNull().default(""),
  supportEmail:    varchar("support_email", { length: 255 }).notNull().default(""),
  /**
   * Windows EXE download URL.
   * Leave blank to fall back to the file served from public/downloads/.
   */
  windowsExeUrl:   varchar("windows_exe_url", { length: 512 }).notNull().default(""),
  updatedAt:       datetime("updated_at", { mode: "date", fsp: 3 }),
});

export type DownloadConfig    = typeof downloadConfigsTable.$inferSelect;
export type InsertDownloadConfig = typeof downloadConfigsTable.$inferInsert;
