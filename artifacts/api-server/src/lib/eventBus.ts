/**
 * PostgreSQL LISTEN/NOTIFY event bus keyed by businessId.
 *
 * Replaces the original in-memory registry so that events published on one
 * server instance are delivered to SSE clients connected to any instance —
 * all processes share the same PostgreSQL database and therefore the same
 * notification channel.
 *
 * Interface is identical to the old in-memory bus:
 *   - broadcast(businessId, event)  — NOTIFY the pg channel
 *   - subscribe(businessId, handler) → unsubscribe fn  — LISTEN + local fan-out
 */

import pg from "pg";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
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

// ---------------------------------------------------------------------------
// Channel naming
// ---------------------------------------------------------------------------

/**
 * Derive a safe PostgreSQL channel name from a businessId (UUID).
 * Strip hyphens so the result is a plain alphanumeric identifier that never
 * needs escaping and stays well under PG's 63-byte identifier limit.
 *   e.g. "550e8400-e29b-41d4-a716-446655440000" → "biz_550e8400e29b41d4a716446655440000"
 */
function channelFor(businessId: string): string {
  return `biz_${businessId.replace(/-/g, "")}`;
}

// ---------------------------------------------------------------------------
// Local in-process subscriber registry
// ---------------------------------------------------------------------------
// Each SSE connection registers a handler here. The LISTEN client forwards
// PG notifications to every handler registered under the matching businessId.

const registry = new Map<string, Set<Handler>>();
const publisherId = randomUUID();

function deliverLocally(businessId: string, event: BusinessEvent): void {
  registry.get(businessId)?.forEach((handler) => {
    try { handler(event); }
    catch (err) { logger.error({ err }, "eventBus: local handler failed"); }
  });
}

// ---------------------------------------------------------------------------
// Dedicated LISTEN client
// ---------------------------------------------------------------------------
// pg.Client (not Pool) is required because LISTEN state is per-connection.
// A single persistent client handles all channels for this process.

let listenClient: pg.Client | null = null;
let connectingClient: Promise<pg.Client> | null = null;

/** Channels this process is currently LISTENing on. */
const listeningChannels = new Set<string>();

async function createListenClient(): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
  });

  await client.connect();

  client.on("notification", (msg) => {
    if (!msg.payload) return;
    let parsed: { businessId: string; event: BusinessEvent; publisherId?: string };
    try {
      parsed = JSON.parse(msg.payload);
    } catch {
      logger.warn({ payload: msg.payload }, "eventBus: malformed notification payload");
      return;
    }
    // The writing process already delivered this committed change. Other
    // processes still receive it through PostgreSQL, without duplicate reads.
    if (parsed.publisherId !== publisherId) deliverLocally(parsed.businessId, parsed.event);
  });

  client.on("error", (err) => {
    logger.error({ err }, "eventBus LISTEN client error — will reconnect");
    // Null out so the next call to getListenClient() creates a fresh one.
    listenClient = null;
    listeningChannels.clear();
    // Attempt reconnect after a brief back-off.
    setTimeout(() => reconnectAndRelisten(), 5_000);
  });

  return client;
}

async function getListenClient(): Promise<pg.Client> {
  if (listenClient) return listenClient;
  connectingClient ??= createListenClient().then((client) => {
    listenClient = client;
    return client;
  }).finally(() => { connectingClient = null; });
  return connectingClient;
}

/** After a reconnect, re-LISTEN on every channel we previously had. */
async function reconnectAndRelisten(): Promise<void> {
  // Collect all businessIds that still have active handlers.
  const businessIds = Array.from(registry.keys());
  try {
    const client = await getListenClient();
    for (const businessId of businessIds) {
      const channel = channelFor(businessId);
      await client.query(`LISTEN ${channel}`);
      listeningChannels.add(channel);
      // A live HTTP stream can survive a dropped database listener. Tell its
      // clients to fetch changes that happened while LISTEN was reconnecting.
      registry.get(businessId)?.forEach((handler) => {
        try { handler({ type: "sync.required", payload: {} }); }
        catch (err) { logger.error({ err }, "eventBus: resync handler failed"); }
      });
    }
    logger.info({ count: businessIds.length }, "eventBus: reconnected and re-listening");
  } catch (err) {
    logger.error({ err }, "eventBus: reconnect failed — retrying in 5 s");
    listenClient = null;
    listeningChannels.clear();
    setTimeout(() => reconnectAndRelisten(), 5_000);
  }
}

/** Ensure this process is LISTENing on the channel for the given businessId. */
async function ensureListening(businessId: string): Promise<void> {
  const channel = channelFor(businessId);
  if (listeningChannels.has(channel)) return;
  const client = await getListenClient();
  await client.query(`LISTEN ${channel}`);
  listeningChannels.add(channel);
}

// ---------------------------------------------------------------------------
// Public API (same signature as the previous in-memory bus)
// ---------------------------------------------------------------------------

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

  let active = true;
  ensureListening(businessId).then(() => {
    if (active) readiness?.ready();
  }).catch((err) => {
    logger.error({ err, businessId }, "eventBus: failed to LISTEN on channel");
    if (active) readiness?.failed();
  });

  return () => {
    active = false;
    const handlers = registry.get(businessId);
    if (!handlers) return;
    handlers.delete(handler);
    if (handlers.size === 0) registry.delete(businessId);
    // We intentionally leave the LISTEN active — it is harmless and avoids
    // the round-trip cost of UNLISTEN when the same business reconnects soon.
  };
}

/**
 * Broadcast an event to all SSE clients subscribed to this business,
 * across every server instance connected to the same database.
 */
export function broadcast(businessId: string, event: BusinessEvent): void {
  const channel = channelFor(businessId);
  const payload = JSON.stringify({ businessId, event, publisherId });

  // Never make readers on this process wait for another database round trip,
  // or lose their update just because the separate LISTEN connection dropped.
  // Callers broadcast only after the ledger transaction has committed.
  deliverLocally(businessId, event);

  // Use the shared pool for NOTIFY — a regular query, no persistent state needed.
  pool
    .query("SELECT pg_notify($1, $2)", [channel, payload])
    .catch((err) => {
      logger.error({ err, businessId, event }, "eventBus: pg_notify failed");
    });
}
