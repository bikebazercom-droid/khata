/**
 * MySQL-compatible realtime event bus keyed by businessId.
 *
 * - Same-process SSE clients receive events immediately in memory, without polling.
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

const POLL_INTERVAL_MS = 250;
const MAX_POLL_BACKOFF_MS = 5_000;
const RETENTION_MS = 5 * 60_000;
const PRUNE_INTERVAL_MS = 60_000;

const registry = new Map<string, Set<Handler>>();
const publisherId = randomUUID();

let pollTimer: NodeJS.Timeout | null = null;
let lastSeenEventId = 0;
let polling = false;
let initializedCursor = false;
let cursorInitialization: Promise<boolean> | null = null;
let cursorInitializationError: unknown = null;
let consecutivePollFailures = 0;
let lastPruneAt = 0;

function getErrorCode(error: unknown): string {
  if (typeof error !== "object" || error === null || !("code" in error)) return "unknown";
  const code = error.code;
  return typeof code === "string" ? code.slice(0, 64) : "unknown";
}

function deliverLocally(businessId: string, event: BusinessEvent): void {
  registry.get(businessId)?.forEach((handler) => {
    try {
      handler(event);
    } catch (err) {
      logger.error({ err }, "eventBus: local handler failed");
    }
  });
}

async function initCursor(): Promise<boolean> {
  if (initializedCursor) return true;
  if (cursorInitialization) return cursorInitialization;

  const initialization = (async () => {
    try {
      const [latest] = await db
        .select({ id: realtimeEventsTable.id })
        .from(realtimeEventsTable)
        .orderBy(desc(realtimeEventsTable.id))
        .limit(1);
      if (latest) lastSeenEventId = latest.id;
      initializedCursor = true;
      cursorInitializationError = null;
      return true;
    } catch (err) {
      // The database or table may not be ready yet; polling will retry with backoff.
      cursorInitializationError = err;
      return false;
    }
  })();
  cursorInitialization = initialization;
  try {
    return await initialization;
  } finally {
    if (cursorInitialization === initialization) cursorInitialization = null;
  }
}

async function pollRemoteEvents(): Promise<void> {
  if (polling || registry.size === 0) return;
  polling = true;
  try {
    if (!await initCursor()) {
      throw cursorInitializationError ?? new Error("Realtime event cursor is not ready");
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

    consecutivePollFailures = 0;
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
    consecutivePollFailures += 1;
    if (consecutivePollFailures === 1 || consecutivePollFailures % 10 === 0) {
      logger.warn(
        { errorCode: getErrorCode(err), consecutiveFailures: consecutivePollFailures },
        "eventBus: remote poll unavailable; cross-instance updates may be delayed",
      );
    }
  } finally {
    polling = false;
    const backoff = Math.min(
      MAX_POLL_BACKOFF_MS,
      POLL_INTERVAL_MS * 2 ** Math.min(Math.max(0, consecutivePollFailures - 1), 5),
    );
    schedulePoll(backoff);
  }
}

function schedulePoll(delayMs = POLL_INTERVAL_MS): void {
  if (pollTimer || registry.size === 0) return;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void pollRemoteEvents();
  }, delayMs);
  pollTimer.unref?.();
}

function ensurePollerRunning(): void {
  schedulePoll();
}

function stopPollerIfIdle(): void {
  if (registry.size > 0 || !pollTimer) return;
  clearTimeout(pollTimer);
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
      logger.warn(
        { errorCode: getErrorCode(err), businessId, eventType: event.type },
        "eventBus: event persistence failed; other API instances may not receive the update",
      );
    });
}
