import { randomUUID } from "node:crypto";
import express from "express";
import { createServer, type Server } from "node:http";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { appUsersTable, businessesTable, db, ledgerEntriesTable, partiesTable, workerPartyAssignmentsTable } from "@workspace/db";
import type { BusinessEvent } from "../lib/eventBus";
import { createOwnerEntryNotificationsBestEffort } from "../lib/ownerNotifications";
vi.mock("../lib/ownerNotifications", () => ({
  createOwnerEntryNotificationsBestEffort: vi.fn().mockResolvedValue([]),
  publishOwnerEntryNotifications: vi.fn(),
}));
const bus = vi.hoisted(() => ({
  handler: null as ((event: BusinessEvent) => void) | null,
  ready: null as (() => void) | null,
  businessId: "",
  unsubscribe: vi.fn(),
  listeners: [] as Array<{ businessId: string; handler: (event: BusinessEvent) => void }>,
}));
vi.mock("../lib/eventBus", () => ({
  subscribe: (businessId: string, handler: (event: BusinessEvent) => void, readiness: { ready: () => void }) => {
    bus.businessId = businessId; bus.handler = handler; bus.ready = readiness.ready;
    const listener = { businessId, handler };
    bus.listeners.push(listener);
    return () => {
      bus.listeners = bus.listeners.filter((item) => item !== listener);
      bus.unsubscribe();
    };
  },
  broadcast: (businessId: string, event: BusinessEvent) => {
    bus.listeners.filter((item) => item.businessId === businessId).forEach((item) => item.handler(event));
  },
}));
import eventsRouter from "./events";
import { enforceRoleAccess } from "../middlewares/roleAccess";
import partiesRouter from "./parties";

describe("staff live ledger updates", () => {
  let businessId: string, staffId: string, assignedId: string, privateId: string;
  let server: Server;
  let base: string;
  const output: string[] = [];
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const owner = req.headers["x-test-role"] === "owner";
    Object.assign(req, { businessId, userId: owner ? "live-test-owner" : staffId, role: owner ? "owner" : "staff", status: "active" });
    const write = res.write.bind(res);
    res.write = ((chunk: unknown) => {
      output.push(String(chunk));
      return write(chunk as string);
    }) as typeof res.write;
    next();
  });
  app.use(enforceRoleAccess, eventsRouter, partiesRouter);
  app.get("/settings", (_req, res) => { res.json({ secret: true }); });

  beforeAll(async () => {
    businessId = randomUUID();
    await db.insert(businessesTable).values({ id: businessId, name: "Live staff book" });
    staffId = randomUUID();
    await db.insert(appUsersTable).values({ id: staffId, businessId, role: "staff" });
    assignedId = randomUUID();
    privateId = randomUUID();
    await db.insert(partiesTable).values([
      { id: assignedId, name: "Assigned live party", role: "CUSTOMER", businessId, phone: "" },
      { id: privateId, name: "Unassigned live party", role: "CUSTOMER", businessId, phone: "" },
    ]);
    await db.insert(workerPartyAssignmentsTable).values({ userId: staffId, partyId: assignedId });
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(async () => {
    await vi.waitFor(() => expect(bus.listeners).toHaveLength(0));
  });
  afterAll(async () => {
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (staffId) {
      await db.delete(workerPartyAssignmentsTable).where(eq(workerPartyAssignmentsTable.userId, staffId));
      await db.delete(appUsersTable).where(eq(appUsersTable.id, staffId));
    }
    if (assignedId && privateId) {
      await db.delete(ledgerEntriesTable).where(inArray(ledgerEntriesTable.partyId, [assignedId, privateId]));
      await db.delete(partiesTable).where(inArray(partiesTable.id, [assignedId, privateId]));
    }
    if (businessId) await db.delete(businessesTable).where(eq(businessesTable.id, businessId));
  });

  it("allows staff streaming without granting owner-only settings access", async () => {
    const controller = new AbortController();
    try {
      const stream = await fetch(`${base}/events`, { signal: controller.signal });
      expect(stream.status).toBe(200);
      expect(stream.headers.get("content-type")).toContain("text/event-stream");
      expect(bus.businessId).toBe(businessId);
      expect(output.join("")).not.toContain("event: connected");
      bus.ready!();
      expect(output.join("")).toContain("event: connected");
      expect((await request(app).get("/settings")).status).toBe(403);
    } finally { controller.abort(); }
  });

  it("pushes a committed entry to both open staff sessions without a polling wait", async () => {
    output.length = 0;
    const one = new AbortController();
    const two = new AbortController();
    try {
      await fetch(`${base}/events`, { signal: one.signal }); bus.ready!();
      await fetch(`${base}/events`, { signal: two.signal }); bus.ready!();
      const saved = await request(app).post(`/parties/${assignedId}/ledger-entries`)
        .send({ type: "YOU_GAVE", amount: 100, description: "Two-session live test" });
      expect(saved.status, saved.text).toBe(201);
      await vi.waitFor(() => expect(output.filter((chunk) => chunk.includes("event: ledger.created"))).toHaveLength(2));
      const [party] = await db.select().from(partiesTable).where(eq(partiesTable.id, assignedId));
      expect(Number(party!.currentBalance)).toBe(100);
    } finally { one.abort(); two.abort(); }
  });

  it("returns a committed staff entry while optional owner notifications are still pending", async () => {
    let release!: (value: []) => void;
    vi.mocked(createOwnerEntryNotificationsBestEffort).mockReturnValueOnce(
      new Promise<[]>((resolve) => { release = resolve; }),
    );
    try {
      const saved = await request(app).post(`/parties/${assignedId}/ledger-entries`)
        .send({ type: "YOU_GOT", amount: 25, description: "Notification is not a write dependency" })
        .timeout({ response: 2000 });
      expect(saved.status).toBe(201);
    } finally { release([]); }
  });

  it("refreshes the source and counterparty on adjustment create, edit and delete without leaking the private ledger", async () => {
    await db.update(appUsersTable).set({ adjustmentPartyIds: [assignedId, privateId] })
      .where(eq(appUsersTable.id, staffId));
    const staffStream = new AbortController();
    const ownerStream = new AbortController();
    try {
      await fetch(`${base}/events`, { signal: staffStream.signal }); bus.ready!();
      await fetch(`${base}/events`, {
        signal: ownerStream.signal, headers: { "x-test-role": "owner" },
      }); bus.ready!();
      const assertEvents = async (type: string) => {
        await vi.waitFor(() => expect(output.filter(c => c.includes(`event: ${type}`))).toHaveLength(3));
        const frames = output.filter(c => c.includes(`event: ${type}`));
        expect(frames.filter(c => c.includes(assignedId))).toHaveLength(2);
        expect(frames.filter(c => c.includes(privateId))).toHaveLength(1);
      };
      output.length = 0;
      const saved = await request(app).post(`/parties/${assignedId}/ledger-entries`)
        .send({ type: "YOU_GAVE", amount: 50, isTransfer: true, transferPartyId: privateId });
      expect(saved.status, saved.text).toBe(201);
      await assertEvents("ledger.created");
      const counterBalance = async () => {
        const response = await request(app).get(`/parties/${privateId}`).set("x-test-role", "owner");
        expect(response.status).toBe(200);
        return response.body.currentBalance;
      };
      expect(await counterBalance()).toBe(50);
      output.length = 0;
      const edited = await request(app).patch(`/parties/${assignedId}/ledger-entries/${saved.body.id}`)
        .send({ amount: 75 });
      expect(edited.status, edited.text).toBe(200);
      await assertEvents("ledger.updated");
      expect(await counterBalance()).toBe(75);
      output.length = 0;
      // Deletion remains owner-only; staff receive the resulting update.
      const deleted = await request(app).delete(`/parties/${assignedId}/entries/${saved.body.id}`)
        .set("x-test-role", "owner");
      expect(deleted.status, deleted.text).toBe(200);
      await assertEvents("ledger.deleted");
      expect(await counterBalance()).toBe(0);
    } finally { staffStream.abort(); ownerStream.abort(); }
  });

  it("notifies only the affected staff of removal before ending their revoked stream", async () => {
    output.length = 0;
    const controller = new AbortController();
    try {
      await fetch(`${base}/events`, { signal: controller.signal });
      bus.ready!();
      bus.handler!({ type: "access.changed", payload: { userId: "another-staff", confidential: "not-for-this-session" } });
      expect(output.join("")).not.toContain("event: access.changed");
      await db.update(appUsersTable).set({ workerAccessDeletedAt: new Date() }).where(eq(appUsersTable.id, staffId));
      bus.handler!({ type: "access.changed", payload: { userId: staffId } });
      expect(output.join("")).toContain("event: access.changed\ndata: {}");
      expect(output.join("")).not.toContain(staffId);
    } finally {
      controller.abort();
      await db.update(appUsersTable).set({ workerAccessDeletedAt: null }).where(eq(appUsersTable.id, staffId));
    }
  });

  it("delivers assigned-party changes, hides private events, and stops after access revocation", async () => {
    output.length = 0;
    bus.unsubscribe.mockClear();
    const controller = new AbortController();
    try {
      await fetch(`${base}/events`, { signal: controller.signal });
      bus.ready!();
      bus.handler!({ type: "ledger.created", payload: { partyId: assignedId, entryId: "entry", confidential: "owner-only" } });
      await vi.waitFor(() => expect(output.join("")).toContain("event: ledger.created"));
      expect(output.join("")).toContain(assignedId);
      expect(output.join("")).not.toContain("owner-only");
      const before = output.join("");
      bus.handler!({ type: "ledger.created", payload: { partyId: privateId } });
      bus.handler!({ type: "notification.created", payload: { recipientUserId: staffId, text: "private alert" } });
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(output.join("")).toBe(before);
      await db.update(appUsersTable).set({ status: "suspended" }).where(eq(appUsersTable.id, staffId));
      bus.handler!({ type: "ledger.updated", payload: { partyId: assignedId } });
      await vi.waitFor(() => expect(bus.unsubscribe).toHaveBeenCalled());
      expect(output.join("")).not.toContain("event: ledger.updated");
    } finally { controller.abort(); }
  });
});
