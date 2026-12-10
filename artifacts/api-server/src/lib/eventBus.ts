/**
 * MySQL-compatible realtime event bus keyed by businessId.
 *
 * - Same-process SSE clients receive events immediately in memory (0ms latency).
 * - Multi-instance deployments share events through the short-lived
 *   `realtime_events` table without requiring PostgreSQL LISTEN/NOTIFY.
 */

import { randomUUID } from "node:crypto";
import { and, asc, desc, gt, inArray, lte, ne } from "drizzle-orm";
import { db, realtimeEventsTable } from "@workspace/db";
import { logger } from "./logger";

export type EventType =
  | "access.changed"
  | "sync.required"
  | "party.created"
  | "party.updated"
  | "party.deleted"
  | "ledger.created"
  | "ledger.deleted"
  | "ledger.updated"
  | "notification.created"
  | "notification.updated"
  | "settings.updated";

export interface BusinessEvent {
  type: EventType;
  /** Arbitrary JSON payload the client uses to decide which queries to invalidate. */
  payload: Record<string, unknown>;
}

type Handler = (event: BusinessEvent) => void;

const POLL_INTERVAL_MS = 1_500;
const RETENTION_MS = 5 * 60_000;
const PRUNE_INTERVAL_MS = 60_000;

const registry = new Map<string, Set<Handler>>();
const publisherId = randomUUID();

let pollTimer: NodeJS.Timeout | null = null;
let lastSeenEventId = 0;
let polling = false;
let initializedCursor = false;
let lastPruneAt = 0;

function deliverLocally(businessId: string, event: BusinessEvent): void {
  registry.get(businessId)?.forEach((handler) => {
    try {
      handler(event);
    } catch (err) {
      logger.error({ err }, "eventBus: local handler failed");
    }
  });
}

async function initCursor(): Promise<void> {
  if (initializedCursor) return;
  try {
    const [latest] = await db
      .select({ id: realtimeEventsTable.id })
      .from(realtimeEventsTable)
      .orderBy(desc(realtimeEventsTable.id))
      .limit(1);
    if (latest) {
      lastSeenEventId = latest.id;
    }
    initializedCursor = true;
  } catch {
    // Table may not exist yet in unit tests or before initial migration.
  }
}

async function pollRemoteEvents(): Promise<void> {
  if (polling || registry.size === 0) return;
  polling = true;
  try {
    if (!initializedCursor) {
      await initCursor();
      return;
    }
    const businessIds = Array.from(registry.keys());
    if (businessIds.length === 0) return;

    const rows = await db
      .select()
      .from(realtimeEventsTable)
      .where(
        and(
          gt(realtimeEventsTable.id, lastSeenEventId),
          inArray(realtimeEventsTable.businessId, businessIds),
          ne(realtimeEventsTable.publisherId, publisherId),
        ),
      )
      .orderBy(asc(realtimeEventsTable.id))
      .limit(100);

    for (const row of rows) {
      if (row.id > lastSeenEventId) lastSeenEventId = row.id;
      deliverLocally(row.businessId, {
        type: row.eventType as EventType,
        payload: (row.payload ?? {}) as Record<string, unknown>,
      });
    }

    const now = Date.now();
    if (now - lastPruneAt >= PRUNE_INTERVAL_MS) {
      lastPruneAt = now;
      await db
        .delete(realtimeEventsTable)
        .where(lte(realtimeEventsTable.createdAt, new Date(now - RETENTION_MS)))
        .catch(() => {});
    }
  } catch (err) {
    logger.debug({ err }, "eventBus: remote poll skipped");
  } finally {
    polling = false;
  }
}

function ensurePollerRunning(): void {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    void pollRemoteEvents();
  }, POLL_INTERVAL_MS);
  pollTimer.unref?.();
}

function stopPollerIfIdle(): void {
  if (registry.size > 0 || !pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = null;
}

/**
 * Register an SSE handler for a business. Returns an unsubscribe function
 * the caller must invoke when the connection closes.
 */
export function subscribe(
  businessId: string,
  handler: Handler,
  readiness?: { ready: () => void; failed: () => void },
): () => void {
  if (!registry.has(businessId)) registry.set(businessId, new Set());
  registry.get(businessId)!.add(handler);
  ensurePollerRunning();

  // In-process delivery is immediately ready; also initialize cursor in background.
  readiness?.ready();
  void initCursor();

  return () => {
    const handlers = registry.get(businessId);
    if (!handlers) return;
    handlers.delete(handler);
    if (handlers.size === 0) registry.delete(businessId);
    stopPollerIfIdle();
  };
}

/**
 * Broadcast an event to all SSE clients subscribed to this business.
 * Delivers immediately in-process and records to MySQL for any peer workers.
 */
export function broadcast(businessId: string, event: BusinessEvent): void {
  deliverLocally(businessId, event);

  void db
    .insert(realtimeEventsTable)
    .values({
      businessId,
      publisherId,
      eventType: event.type,
      payload: event.payload,
      createdAt: new Date(),
    })
    .catch((err) => {
      logger.debug({ err, businessId, event }, "eventBus: remote event insert skipped");
    });
}
