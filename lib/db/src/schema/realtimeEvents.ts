import { bigint, datetime, index, json, mysqlTable, varchar } from "drizzle-orm/mysql-core";

/**
 * Short-lived cross-process event log replacing PostgreSQL LISTEN/NOTIFY.
 * Same-process SSE subscribers still receive events immediately in memory;
 * other Node workers poll this table by auto-incrementing id.
 */
export const realtimeEventsTable = mysqlTable(
  "realtime_events",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    businessId: varchar("business_id", { length: 36 }).notNull(),
    publisherId: varchar("publisher_id", { length: 36 }).notNull(),
    eventType: varchar("event_type", { length: 64 }).notNull(),
    payload: json("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull().$defaultFn(() => new Date()),
  },
  (table) => [
    index("realtime_events_business_id_idx").on(table.businessId, table.id),
    index("realtime_events_created_at_idx").on(table.createdAt),
  ],
);

export type RealtimeEventRow = typeof realtimeEventsTable.$inferSelect;
