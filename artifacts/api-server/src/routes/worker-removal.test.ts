import { createHmac, randomUUID } from "node:crypto";
import express, { type Response } from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appUsersTable, businessesTable, businessSettingsTable, db, ledgerEntriesTable,
  otpCodesTable, partiesTable, userBusinessesTable, userLoginEventsTable,
  workerInvitesTable, workerPartyAssignmentsTable,
} from "@workspace/db";
import {
  getOrCreatePhoneUser, issuePhoneSession, requireAuth, type AuthenticatedRequest,
} from "../middlewares/requireAuth";

const mocks = vi.hoisted(() => ({ firebase: vi.fn(), broadcast: vi.fn() }));
vi.mock("../lib/firebaseAuth", () => ({ verifyFirebaseIdToken: mocks.firebase }));
vi.mock("../lib/eventBus", () => ({ broadcast: mocks.broadcast }));
import authRouter from "./auth";
import ownerRouter from "./owner";
import partiesRouter from "./parties";
import { enforceRoleAccess } from "../middlewares/roleAccess";

const app = express();
app.use(express.json(), cookieParser());
app.use((req, _res, next) => {
  Object.assign(req, { log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } });
  next();
});
app.use(authRouter);
app.use(requireAuth, enforceRoleAccess, ownerRouter, partiesRouter);

function phoneCookie(user: typeof appUsersTable.$inferSelect): string {
  let cookie = "";
  issuePhoneSession({ cookie: (key: string, value: string) => { cookie = `${key}=${value}`; } } as unknown as Response, {
    userId: user.id, businessId: user.businessId, phone: user.phone!,
    sessionVersion: user.phoneSessionVersion,
  });
  return cookie;
}

describe("removed workers can use a separate private book after verified sign-in", () => {
  let originalBook: string;
  let partyId: string;
  let staff: typeof appUsersTable.$inferSelect;
  let owner: typeof appUsersTable.$inferSelect;
  let ownerCookie: string;
  let oldStaffCookie: string;

  beforeEach(async () => {
    mocks.broadcast.mockClear();
    const suffix = randomUUID();
    originalBook = randomUUID();
    await db.insert(businessesTable).values({ id: originalBook, name: `Removal test ${suffix}` });
    await db.insert(businessSettingsTable).values({ businessId: originalBook, storeName: "Employer book" });
    partyId = randomUUID();
    await db.insert(partiesTable).values({
      id: partyId, businessId: originalBook, name: "Employer private customer", role: "CUSTOMER", phone: "",
    });
    const ownerId = randomUUID();
    const staffId = randomUUID();
    await db.insert(appUsersTable).values([
      { id: ownerId, businessId: originalBook, role: "owner", phone: `owner-${suffix}`, language: "en" },
      {
        id: staffId,
        businessId: originalBook, role: "staff", phone: `+88017${Math.floor(Math.random() * 1e8).toString().padStart(8, "0")}`,
        firebaseUid: `firebase-${suffix}`, supabaseUid: randomUUID(),
        verifiedEmail: `${suffix}@example.test`, adjustmentPartyIds: [partyId], language: "en",
      },
    ]);
    const [ownerRow] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, ownerId)).limit(1);
    const [staffRow] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, staffId)).limit(1);
    owner = ownerRow!;
    staff = staffRow!;
    await db.insert(userBusinessesTable).values([owner, staff].map((user) => ({ userId: user.id, businessId: originalBook })));
    await db.insert(workerPartyAssignmentsTable).values({ userId: staff.id, partyId });
    await db.insert(workerInvitesTable).values({
      businessId: originalBook, email: staff.verifiedEmail, partyIds: [partyId],
      adjustmentPartyIds: [partyId], status: "claimed", claimedUserId: staff.id,
    });
    await db.insert(ledgerEntriesTable).values({
      partyId, type: "YOU_GAVE", amount: "123", description: "Historical staff entry", createdByUserId: staff.id,
    });
    ownerCookie = phoneCookie(owner);
    oldStaffCookie = phoneCookie(staff);
    mocks.firebase.mockResolvedValue({ uid: staff.firebaseUid, email: staff.verifiedEmail });
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public-test-only-key");
    vi.stubEnv("VITE_SUPABASE_URL", "https://identity.example.test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      id: staff.supabaseUid, email: staff.verifiedEmail, email_confirmed_at: new Date().toISOString(),
      identities: [{ provider: "google", identity_data: { email: staff.verifiedEmail, email_verified: true } }],
    }), { status: 200 })));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    if (!originalBook) return;
    const ids = [owner.id, staff.id];
    const users = await db.select().from(appUsersTable).where(inArray(appUsersTable.id, ids));
    const books = [...new Set([originalBook, ...users.map((user) => user.businessId)])];
    await db.delete(otpCodesTable).where(eq(otpCodesTable.phone, staff.phone!));
    await db.delete(ledgerEntriesTable).where(eq(ledgerEntriesTable.partyId, partyId));
    await db.delete(workerInvitesTable).where(inArray(workerInvitesTable.businessId, books));
    await db.delete(workerPartyAssignmentsTable).where(inArray(workerPartyAssignmentsTable.userId, ids));
    await db.delete(userBusinessesTable).where(inArray(userBusinessesTable.userId, ids));
    await db.delete(userLoginEventsTable).where(inArray(userLoginEventsTable.userId, ids));
    await db.delete(appUsersTable).where(inArray(appUsersTable.id, ids));
    await db.delete(partiesTable).where(eq(partiesTable.id, partyId));
    await db.delete(businessSettingsTable).where(inArray(businessSettingsTable.businessId, books));
    await db.delete(businessesTable).where(inArray(businessesTable.id, books));
  });

  async function removeStaff() {
    const deleted = await request(app).delete(`/owner/workers/${staff.id}`).set("Cookie", ownerCookie);
    expect(deleted.status, deleted.text).toBe(204);
    expect(mocks.broadcast).toHaveBeenCalledWith(originalBook, {
      type: "access.changed", payload: { userId: staff.id },
    });
    const membership = await db.select().from(userBusinessesTable).where(and(
      eq(userBusinessesTable.userId, staff.id), eq(userBusinessesTable.businessId, originalBook),
    ));
    expect(membership).toHaveLength(0);
    expect((await request(app).get("/auth/me").set("Cookie", oldStaffCookie)).status).toBe(403);
    expect((await request(app).get("/owner/workers").set("Cookie", ownerCookie)).body.workers).toEqual([]);
  }

  it.each(["phone", "firebase", "supabase"])("releases %s identity without restoring employer access or losing attribution", async (provider) => {
    await removeStaff();
    let signedIn;
    if (provider === "phone") {
      const code = "482139";
      await db.insert(otpCodesTable).values({
        phone: staff.phone!, code: createHmac("sha256", process.env.SESSION_SECRET!).update(`${staff.phone}:${code}`).digest("hex"),
        expiresAt: new Date(Date.now() + 60_000),
      });
      signedIn = await request(app).post("/auth/phone/verify-otp").send({ phone: staff.phone, code });
    } else if (provider === "firebase") {
      signedIn = await request(app).post("/auth/firebase/session").send({ idToken: "verified-test-provider-token" });
    } else {
      signedIn = await request(app).post("/auth/supabase/session").send({ accessToken: "verified-test-provider-token" });
    }
    expect(signedIn.status, signedIn.text).toBe(200);
    const cookie = signedIn.get("set-cookie")![0]!.split(";")[0]!;
    const me = await request(app).get("/auth/me").set("Cookie", cookie);
    expect(me.status, me.text).toBe(200);
    expect(me.body.role).toBe("owner");
    expect(me.body.userId).toBe(staff.id);
    expect(me.body.businessId).not.toBe(originalBook);
    expect(me.body.businessName).toBe("");
    expect(me.body.needsBookName).toBe(true);
    const [settings] = await db.select().from(businessSettingsTable)
      .where(eq(businessSettingsTable.businessId, me.body.businessId));
    expect(settings?.storeName).toBe("");
    expect((await request(app).get("/owner/parties").set("Cookie", cookie)).body).toEqual([]);
    expect((await request(app).get(`/parties/${partyId}`).set("Cookie", cookie)).status).toBe(404);
    expect((await request(app).get("/owner/parties").set("Cookie", cookie).set("x-business-id", originalBook)).status).toBe(403);
    expect((await request(app).get("/auth/me").set("Cookie", oldStaffCookie)).status).toBe(401);
    expect((await request(app).post(`/parties/${partyId}/ledger-entries`).set("Cookie", oldStaffCookie)
      .send({ type: "YOU_GAVE", amount: 50 })).status).toBe(401);
    const activity = await request(app).get("/owner/activity").set("Cookie", ownerCookie);
    expect(activity.body.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorId: staff.id, description: "Historical staff entry" }),
    ]));
    const assignments = await db.select().from(workerPartyAssignmentsTable).where(eq(workerPartyAssignmentsTable.userId, staff.id));
    expect(assignments).toHaveLength(0);
    const invites = await db.select().from(workerInvitesTable).where(eq(workerInvitesTable.claimedUserId, staff.id));
    expect(invites.every((invite) => invite.status === "revoked" && invite.partyIds.length === 0)).toBe(true);
  });

  it("creates only one private book under concurrent verified retries", async () => {
    await removeStaff();
    const recovered = await Promise.all(Array.from({ length: 3 }, () => getOrCreatePhoneUser(staff.phone!)));
    expect(new Set(recovered.map((user) => user.businessId)).size).toBe(1);
    expect(recovered.every((user) => user.role === "owner" && user.businessId !== originalBook)).toBe(true);
    const memberships = await db.select().from(userBusinessesTable).where(eq(userBusinessesTable.userId, staff.id));
    expect(memberships).toHaveLength(1);
  });

  it("does not turn temporary suspension into a personal-book recovery", async () => {
    const changed = await request(app).patch(`/owner/workers/${staff.id}`).set("Cookie", ownerCookie).send({ status: "suspended" });
    expect(changed.status).toBe(200);
    expect(mocks.broadcast).toHaveBeenCalledWith(originalBook, { type: "access.changed", payload: { userId: staff.id } });
    const user = await getOrCreatePhoneUser(staff.phone!);
    expect(user).toMatchObject({ role: "staff", status: "suspended", businessId: originalBook });
  });

  it("never recovers a deleted owner's account through the removed-staff path", async () => {
    await db.update(appUsersTable).set({ workerAccessDeletedAt: new Date(), status: "suspended" })
      .where(eq(appUsersTable.id, owner.id));
    const user = await getOrCreatePhoneUser(owner.phone!);
    expect(user).toMatchObject({ role: "owner", status: "suspended", businessId: originalBook });
    expect(user.workerAccessDeletedAt).not.toBeNull();
  });
});
