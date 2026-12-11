import { randomUUID } from "node:crypto";
import { Request, Response, NextFunction } from "express";
import { eq, isNull, isNotNull, and, inArray, lt, sql } from "drizzle-orm";
import jwt from "jsonwebtoken";
import {
  db,
  appUsersTable,
  userLoginEventsTable,
  businessesTable,
  businessSettingsTable,
  partiesTable,
  userBusinessesTable,
  workerInvitesTable,
  workerPartyAssignmentsTable,
  type AppUser,
} from "@workspace/db";
import { createPersonalBookForRemovedStaff } from "../lib/releasedStaff";
import { withLockedMysqlTransaction } from "../lib/mysqlHelpers";
import { clientIp } from "./ipBlock";
import { deviceDescription, recordFailedLoginAttempt } from "../lib/authTelemetry";
import { hashDeletedAccountIdentity } from "../lib/deletedAccountIdentity";

// Fixed UUID for the seed business that owns all pre-auth legacy data.
export const SEED_BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface AuthenticatedRequest extends Request {
  userId: string;
  businessId: string;
  role: "owner" | "staff";
  status: "active" | "suspended";
  authMethod: "firebase" | "google" | "supabase" | "phone" | "dev";
  verifiedEmail?: string;
  phone?: string;
}

// ─── Startup migration ───────────────────────────────────────────────────────

export async function ensureDefaultBusiness(): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      // Do not issue an insert for the reserved row when it already exists.
      // The targeted conflict clause still makes concurrent startup attempts safe.
      const [seedBusiness] = await tx
        .select({ id: businessesTable.id })
        .from(businessesTable)
        .where(eq(businessesTable.id, SEED_BUSINESS_ID))
        .limit(1);

      if (!seedBusiness) {
        await tx
          .insert(businessesTable)
          .ignore()
          .values({ id: SEED_BUSINESS_ID, name: "আমার খাতা" });
      }

      const [confirmedSeedBusiness] = await tx
        .select({ id: businessesTable.id })
        .from(businessesTable)
        .where(eq(businessesTable.id, SEED_BUSINESS_ID))
        .limit(1);
      if (!confirmedSeedBusiness) {
        throw new Error("Default business row is unavailable after initialization");
      }

      await tx
        .update(partiesTable)
        .set({ businessId: SEED_BUSINESS_ID })
        .where(isNull(partiesTable.businessId));

      await tx
        .update(businessSettingsTable)
        .set({ businessId: SEED_BUSINESS_ID })
        .where(isNull(businessSettingsTable.businessId));

      // Read only the fields needed for membership backfill.
      const existingUsers = await tx
        .select({
          id: appUsersTable.id,
          businessId: appUsersTable.businessId,
          workerAccessDeletedAt: appUsersTable.workerAccessDeletedAt,
        })
        .from(appUsersTable);
      for (const user of existingUsers) {
        if (user.workerAccessDeletedAt) continue;
        await tx
          .insert(userBusinessesTable)
          .ignore()
          .values({ userId: user.id, businessId: user.businessId });
      }
    });
  } catch (err) {
    console.error("[startup] ensureDefaultBusiness failed:", err);
  }
}

// ─── JIT user provisioning ───────────────────────────────────────────────────

async function linkUserBusiness(userId: string, businessId: string) {
  await db
    .insert(userBusinessesTable)
    .ignore()
    .values({ userId, businessId });
}

async function claimWorkerInvite(
  identity: { email?: string; phone?: string; firebaseUid?: string; googleSub?: string; supabaseUid?: string },
  existing?: AppUser,
) {
  return db.transaction(async (tx) => {
    const identityCondition = identity.email
      ? eq(workerInvitesTable.email, identity.email)
      : eq(workerInvitesTable.phone, identity.phone!);
    const [candidate] = await tx.select().from(workerInvitesTable)
      .where(and(identityCondition, eq(workerInvitesTable.status, "pending"))).limit(1);
    if (!candidate) return null;
    // Access mutations and claims lock business before invite/user, consistently.
    await tx.select({ id: businessesTable.id }).from(businessesTable)
      .where(eq(businessesTable.id, candidate.businessId)).for("update");
    const [invite] = await tx.select().from(workerInvitesTable)
      .where(and(identityCondition, eq(workerInvitesTable.status, "pending")))
      .for("update").limit(1);
    if (!invite) return null;
    if (existing && (existing.businessId !== invite.businessId || existing.role !== "staff")) return null;
    let staffId: string;
    if (existing) {
      await tx.update(appUsersTable).set({
        workerAccessDeletedAt: null, status: "active", adjustmentPartyIds: [],
        ...(identity.firebaseUid ? { firebaseUid: identity.firebaseUid } : {}),
        ...(identity.googleSub ? { googleSub: identity.googleSub } : {}),
        ...(identity.supabaseUid ? { supabaseUid: identity.supabaseUid } : {}),
      }).where(and(eq(appUsersTable.id, existing.id), eq(appUsersTable.status, "suspended"),
        isNotNull(appUsersTable.workerAccessDeletedAt)));
      const [restored] = await tx.select().from(appUsersTable)
        .where(and(eq(appUsersTable.id, existing.id), eq(appUsersTable.status, "active"), isNull(appUsersTable.workerAccessDeletedAt)))
        .limit(1);
      if (!restored) return null;
      staffId = restored.id;
    } else {
      staffId = randomUUID();
      await tx.insert(appUsersTable).values({
        id: staffId,
        firebaseUid: identity.firebaseUid,
        googleSub: identity.googleSub,
        supabaseUid: identity.supabaseUid,
        verifiedEmail: identity.email,
        phone: identity.phone,
        businessId: invite.businessId,
        role: "staff",
      });
    }
    await tx.delete(workerPartyAssignmentsTable).where(eq(workerPartyAssignmentsTable.userId, staffId));
    await tx.insert(userBusinessesTable)
      .ignore()
      .values({ userId: staffId, businessId: invite.businessId });
    const eligiblePartyIds = invite.partyIds.length
      ? await tx.select({ id: partiesTable.id }).from(partiesTable).where(and(
        eq(partiesTable.businessId, invite.businessId),
        inArray(partiesTable.id, invite.partyIds),
      ))
      : [];
    if (eligiblePartyIds.length) {
      await tx.insert(workerPartyAssignmentsTable).ignore().values(eligiblePartyIds.map(({ id }) => ({
        userId: staffId, partyId: id,
      })));
    }
    const eligibleTargets = invite.adjustmentPartyIds.length
      ? await tx.select({ id: partiesTable.id }).from(partiesTable).where(and(
        eq(partiesTable.businessId, invite.businessId), inArray(partiesTable.id, invite.adjustmentPartyIds),
      )) : [];
    await tx.update(appUsersTable).set({
      adjustmentPartyIds: eligibleTargets.map((p) => p.id),
    }).where(eq(appUsersTable.id, staffId));
    const [updatedStaff] = await tx.select().from(appUsersTable)
      .where(eq(appUsersTable.id, staffId)).limit(1);
    await tx.update(workerInvitesTable).set({
      status: "claimed",
      pendingEmail: null,
      pendingPhone: null,
      claimedAt: new Date(),
      claimedUserId: staffId,
    }).where(and(
      eq(workerInvitesTable.id, invite.id),
      eq(workerInvitesTable.status, "pending"),
    ));
    const [claimedInvite] = await tx.select({ id: workerInvitesTable.id }).from(workerInvitesTable)
      .where(and(eq(workerInvitesTable.id, invite.id), eq(workerInvitesTable.status, "claimed"), eq(workerInvitesTable.claimedUserId, staffId)))
      .limit(1);
    if (!claimedInvite) throw new Error("Worker invitation is no longer pending");
    return updatedStaff!;
  });
}

export async function getOrCreateFirebaseUser(
  firebaseUid: string,
  verifiedEmail: string,
  displayName?: string,
): Promise<AppUser> {
  const email = verifiedEmail.trim().toLowerCase();
  const [byUid] = await db.select().from(appUsersTable)
    .where(eq(appUsersTable.firebaseUid, firebaseUid)).limit(1);
  if (byUid) {
    if (byUid.role === "staff" && byUid.workerAccessDeletedAt) {
      // A still-valid provider session may recover a private book, not reclaim
      // shared permissions from an old session merely because it was invited.
      return createPersonalBookForRemovedStaff(byUid, { firebaseUid });
    }
    return byUid;
  }

  const deletedUid = hashDeletedAccountIdentity("firebase", firebaseUid);
  const [deletedAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.firebaseUid, deletedUid),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const deletedEmail = hashDeletedAccountIdentity("email", email);
  const [deletedEmailAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.verifiedEmail, deletedEmail),
      eq(appUsersTable.role, "owner"),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedEmailAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const emailMatches = await db.select().from(appUsersTable)
    .where(sql`lower(${appUsersTable.verifiedEmail}) = ${email}`).limit(2);
  if (emailMatches.length > 1) {
    throw new Error("Verified email matches multiple accounts; administrator review is required");
  }
  const existing = emailMatches[0];
  if (existing) {
    if (existing.workerAccessDeletedAt) {
      return (await claimWorkerInvite({ email, firebaseUid }, existing))
        ?? createPersonalBookForRemovedStaff(existing, { firebaseUid });
    }
    if (existing.status !== "active") return existing;
    if (existing.firebaseUid && existing.firebaseUid !== firebaseUid) {
      throw new Error("This account is already linked to another Google identity");
    }
    await db.update(appUsersTable)
      .set({ firebaseUid })
      .where(eq(appUsersTable.id, existing.id));
    const [linked] = await db.select().from(appUsersTable)
      .where(eq(appUsersTable.id, existing.id)).limit(1);
    await linkUserBusiness(existing.id, existing.businessId);
    return linked!;
  }

  const invitedStaff = await claimWorkerInvite({ email, firebaseUid });
  if (invitedStaff) return invitedStaff;
  return withLockedMysqlTransaction(`firebase:${firebaseUid}`, async (tx) => {
      const [concurrentUser] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.firebaseUid, firebaseUid)).limit(1);
      if (concurrentUser) return concurrentUser;
      // Public registrations must never inherit the reserved legacy ledger.
      const name = "আমার খাতা";
      const businessId = randomUUID();
      await tx.insert(businessesTable).values({ id: businessId, name });
      await tx.insert(businessSettingsTable).values({ id: randomUUID(), businessId, storeName: name });
      const userId = randomUUID();
      await tx.insert(appUsersTable).values({
        id: userId,
        firebaseUid, verifiedEmail: email, displayName: displayName?.trim() || null,
        businessId, role: "owner",
      });
      await tx.insert(userBusinessesTable).values({ userId, businessId });
      const [user] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.id, userId)).limit(1);
      return user!;
  });
}

export async function getOrCreateGoogleUser(
  googleSub: string,
  verifiedEmail: string,
  displayName?: string,
): Promise<AppUser> {
  const email = verifiedEmail.trim().toLowerCase();
  const [bySub] = await db.select().from(appUsersTable)
    .where(eq(appUsersTable.googleSub, googleSub)).limit(1);
  if (bySub) {
    if (bySub.role === "staff" && bySub.workerAccessDeletedAt) {
      return createPersonalBookForRemovedStaff(bySub, { googleSub });
    }
    return bySub;
  }

  const deletedSub = hashDeletedAccountIdentity("google", googleSub);
  const [deletedAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.googleSub, deletedSub),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const deletedEmail = hashDeletedAccountIdentity("email", email);
  const [deletedEmailAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.verifiedEmail, deletedEmail),
      eq(appUsersTable.role, "owner"),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedEmailAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const emailMatches = await db.select().from(appUsersTable)
    .where(sql`lower(${appUsersTable.verifiedEmail}) = ${email}`).limit(2);
  if (emailMatches.length > 1) {
    throw new Error("Verified email matches multiple accounts; administrator review is required");
  }
  const existing = emailMatches[0];
  if (existing) {
    if (existing.googleSub && existing.googleSub !== googleSub) {
      throw new Error("This account is already linked to another Google identity");
    }
    if (existing.workerAccessDeletedAt) {
      return (await claimWorkerInvite({ email, googleSub }, existing))
        ?? createPersonalBookForRemovedStaff(existing, { googleSub });
    }
    if (existing.status !== "active") return existing;
    await db.update(appUsersTable)
      .set({ googleSub })
      .where(eq(appUsersTable.id, existing.id));
    const [linked] = await db.select().from(appUsersTable)
      .where(eq(appUsersTable.id, existing.id)).limit(1);
    await linkUserBusiness(existing.id, existing.businessId);
    return linked!;
  }

  const invitedStaff = await claimWorkerInvite({ email, googleSub });
  if (invitedStaff) return invitedStaff;

  return withLockedMysqlTransaction(`google-email:${email}`, async (tx) => {
    const [concurrentUser] = await tx.select().from(appUsersTable)
      .where(eq(appUsersTable.googleSub, googleSub)).limit(1);
    if (concurrentUser) return concurrentUser;

    const concurrentEmailMatches = await tx.select().from(appUsersTable)
      .where(sql`lower(${appUsersTable.verifiedEmail}) = ${email}`).limit(2);
    if (concurrentEmailMatches.length > 1) {
      throw new Error("Verified email matches multiple accounts; administrator review is required");
    }
    const concurrentEmailUser = concurrentEmailMatches[0];
    if (concurrentEmailUser) {
      if (concurrentEmailUser.workerAccessDeletedAt) {
        throw new Error("This account's access changed during sign-in. Please try again.");
      }
      if (concurrentEmailUser.status !== "active") return concurrentEmailUser;
      if (concurrentEmailUser.googleSub && concurrentEmailUser.googleSub !== googleSub) {
        throw new Error("This account is already linked to another Google identity");
      }
      await tx.update(appUsersTable).set({ googleSub })
        .where(eq(appUsersTable.id, concurrentEmailUser.id));
      await tx.insert(userBusinessesTable).ignore()
        .values({ userId: concurrentEmailUser.id, businessId: concurrentEmailUser.businessId });
      const [linked] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.id, concurrentEmailUser.id)).limit(1);
      return linked!;
    }

    const businessId = randomUUID();
    await tx.insert(businessesTable).values({ id: businessId, name: "আমার খাতা" });
    await tx.insert(businessSettingsTable).values({
      id: randomUUID(), businessId, storeName: "আমার খাতা",
    });
    const userId = randomUUID();
    await tx.insert(appUsersTable).values({
      id: userId,
      googleSub,
      verifiedEmail: email,
      displayName: displayName?.trim() || null,
      businessId,
      role: "owner",
    });
    await tx.insert(userBusinessesTable).values({ userId, businessId });
    const [user] = await tx.select().from(appUsersTable)
      .where(eq(appUsersTable.id, userId)).limit(1);
    return user!;
  });
}

export async function getOrCreateSupabaseUser(
  supabaseUid: string,
  verifiedEmail: string,
  displayName?: string,
): Promise<AppUser> {
  const email = verifiedEmail.trim().toLowerCase();
  const [byUid] = await db.select().from(appUsersTable)
    .where(eq(appUsersTable.supabaseUid, supabaseUid)).limit(1);
  if (byUid) {
    if (byUid.role === "staff" && byUid.workerAccessDeletedAt) {
      return createPersonalBookForRemovedStaff(byUid, { supabaseUid });
    }
    return byUid;
  }

  const deletedUid = hashDeletedAccountIdentity("supabase", supabaseUid);
  const [deletedAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.supabaseUid, deletedUid),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const deletedEmail = hashDeletedAccountIdentity("email", email);
  const [deletedEmailAccount] = await db.select({ id: appUsersTable.id }).from(appUsersTable)
    .where(and(
      eq(appUsersTable.verifiedEmail, deletedEmail),
      eq(appUsersTable.role, "owner"),
      isNotNull(appUsersTable.workerAccessDeletedAt),
    )).limit(1);
  if (deletedEmailAccount) throw new Error("This account was deleted and cannot be restored by sign-in.");

  const emailMatches = await db.select().from(appUsersTable)
    .where(sql`lower(${appUsersTable.verifiedEmail}) = ${email}`).limit(2);
  if (emailMatches.length > 1) {
    throw new Error("Verified email matches multiple accounts; administrator review is required");
  }
  const existing = emailMatches[0];
  if (existing) {
    if (existing.workerAccessDeletedAt) {
      return (await claimWorkerInvite({ email, supabaseUid }, existing))
        ?? createPersonalBookForRemovedStaff(existing, { supabaseUid });
    }
    if (existing.status !== "active") return existing;
    if (existing.supabaseUid && existing.supabaseUid !== supabaseUid) {
      throw new Error("This account is already linked to another Supabase identity");
    }
    await db.update(appUsersTable)
      .set({ supabaseUid })
      .where(eq(appUsersTable.id, existing.id));
    const [linked] = await db.select().from(appUsersTable)
      .where(eq(appUsersTable.id, existing.id)).limit(1);
    await linkUserBusiness(existing.id, existing.businessId);
    return linked!;
  }

  const invitedStaff = await claimWorkerInvite({ email, supabaseUid });
  if (invitedStaff) return invitedStaff;
  // Public Google sign-ups always start with an empty book, never the
  // reserved business that may still contain data from before sign-in.
  return withLockedMysqlTransaction(`supabase-signup:${supabaseUid}`, async (tx) => {
      const [concurrentUser] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.supabaseUid, supabaseUid)).limit(1);
      if (concurrentUser) return concurrentUser;

      // Use a default name so web Google users can enter the dashboard without
      // the blocking first-book naming step. They can rename it at any time.
      const bookName = "আমার খাতা";
      const businessId = randomUUID();
      await tx.insert(businessesTable).values({ id: businessId, name: bookName });
      await tx.insert(businessSettingsTable).values({ id: randomUUID(), businessId, storeName: bookName });
      const userId = randomUUID();
      await tx.insert(appUsersTable).values({
        id: userId,
        supabaseUid,
        verifiedEmail: email,
        displayName: displayName?.trim() || null,
        businessId,
        role: "owner",
      });
      await tx.insert(userBusinessesTable).values({ userId, businessId });
      const [user] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.id, userId)).limit(1);
      return user!;
  });
}

export async function getOrCreatePhoneUser(
  phone: string,
): Promise<AppUser> {
  const [existing] = await db
    .select()
    .from(appUsersTable)
    .where(eq(appUsersTable.phone, phone));
  if (existing) {
    if (existing.workerAccessDeletedAt) {
      return (await claimWorkerInvite({ phone }, existing))
        ?? createPersonalBookForRemovedStaff(existing);
    }
    await linkUserBusiness(existing.id, existing.businessId);
    return existing;
  }

  const staff = await claimWorkerInvite({ phone });
  if (staff) return staff;
  // Serialize first sign-ins for the same verified number. A retry must not
  // leave an orphan business or fail a unique-phone constraint.
  return withLockedMysqlTransaction(`phone:${phone}`, async (tx) => {
      const [concurrentUser] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.phone, phone)).limit(1);
      if (concurrentUser) return concurrentUser;
      const name = "আমার খাতা";
      const businessId = randomUUID();
      await tx.insert(businessesTable).values({ id: businessId, name });
      await tx.insert(businessSettingsTable).values({ id: randomUUID(), businessId, storeName: name });
      const userId = randomUUID();
      await tx.insert(appUsersTable)
        .values({ id: userId, phone, businessId, role: "owner" });
      await tx.insert(userBusinessesTable).values({ userId, businessId });
      const [user] = await tx.select().from(appUsersTable)
        .where(eq(appUsersTable.id, userId)).limit(1);
      return user!;
  });
}

// ─── Business-id resolution ───────────────────────────────────────────────────

/**
 * Resolve the business requested by the client. Owners may select any business
 * in their user_businesses membership list. Staff remain in their assigned
 * business. An unrecognized selection is denied rather than silently serving
 * the owner's default business under the wrong client-side account label.
 */
async function resolveBusinessId(
  user: AppUser,
  req: Request,
): Promise<string | null> {
  const [ownMembership] = await db.select().from(userBusinessesTable).where(and(
    eq(userBusinessesTable.userId, user.id),
    eq(userBusinessesTable.businessId, user.businessId),
  )).limit(1);
  if (!ownMembership) return null;
  if (user.role === "staff") return user.businessId;
  const requested = req.get("x-business-id")?.trim();
  if (!requested || requested === user.businessId) return user.businessId;

  const [membership] = await db
    .select()
    .from(userBusinessesTable)
    .where(
      and(
        eq(userBusinessesTable.userId, user.id),
        eq(userBusinessesTable.businessId, requested),
      ),
    )
    .limit(1);

  return membership ? membership.businessId : null;
}

// ─── Phone-session JWT ───────────────────────────────────────────────────────

const SESSION_SECRET = process.env.SESSION_SECRET!;
const COOKIE_NAME = "phone_session";
const FIREBASE_COOKIE_NAME = "firebase_session";
const GOOGLE_COOKIE_NAME = "google_session";
const SUPABASE_COOKIE_NAME = "supabase_session";
// Browsers cap persistent cookies at roughly 400 days. Renew the cookie on
// authenticated requests so active phone sessions remain signed in until logout.
export const PHONE_SESSION_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
export const FIREBASE_SESSION_COOKIE_MAX_AGE_MS = PHONE_SESSION_COOKIE_MAX_AGE_MS;
export const NATIVE_WEBVIEW_SESSION_HEADER = "x-banglakhata-native-session";

interface PhoneSessionPayload {
  userId: string;
  businessId?: string;
  phone: string;
  sessionVersion: number;
}

interface FirebaseSessionPayload {
  userId: string;
  businessId: string;
  firebaseUid: string;
  sessionVersion: number;
}

interface GoogleSessionPayload {
  userId: string;
  businessId: string;
  googleSub: string;
  sessionVersion: number;
}

interface SupabaseSessionPayload {
  userId: string;
  businessId: string;
  supabaseUid: string;
  sessionVersion: number;
}

export function isNativeWebViewSessionExchange(req: Request): boolean {
  return req.get(NATIVE_WEBVIEW_SESSION_HEADER) === "1"
    && Boolean(req.headers.authorization?.startsWith("Bearer "));
}

export function createPhoneSessionToken(payload: PhoneSessionPayload): string {
  // Sign only application claims to strip exp/iat from tokens created by old clients.
  // Explicit logout increments phoneSessionVersion server-side.
  return jwt.sign({
    userId: payload.userId,
    businessId: payload.businessId,
    phone: payload.phone,
    sessionVersion: payload.sessionVersion,
  }, SESSION_SECRET);
}

export function issuePhoneSession(
  res: Response,
  payload: PhoneSessionPayload,
  token = createPhoneSessionToken(payload),
): string {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: PHONE_SESSION_COOKIE_MAX_AGE_MS,
    path: "/",
  });
  return token;
}

export function clearPhoneSession(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: "/" });
}

export function issueFirebaseSession(res: Response, payload: FirebaseSessionPayload): void {
  const token = jwt.sign(payload, SESSION_SECRET);
  res.cookie(FIREBASE_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: FIREBASE_SESSION_COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

export function clearFirebaseSession(res: Response): void {
  res.clearCookie(FIREBASE_COOKIE_NAME, { path: "/" });
}

export function issueGoogleSession(res: Response, payload: GoogleSessionPayload): void {
  const token = jwt.sign(payload, SESSION_SECRET);
  res.cookie(GOOGLE_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: FIREBASE_SESSION_COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

export function clearGoogleSession(res: Response): void {
  res.clearCookie(GOOGLE_COOKIE_NAME, { path: "/" });
}

export function issueSupabaseSession(res: Response, payload: SupabaseSessionPayload): void {
  const token = jwt.sign(payload, SESSION_SECRET);
  res.cookie(SUPABASE_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: FIREBASE_SESSION_COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

export function clearSupabaseSession(res: Response): void {
  res.clearCookie(SUPABASE_COOKIE_NAME, { path: "/" });
}

function verifyFirebaseSession(token: string): FirebaseSessionPayload | null {
  try {
    const value = jwt.verify(token, SESSION_SECRET) as Partial<FirebaseSessionPayload>;
    if (
      typeof value.userId !== "string"
      || typeof value.businessId !== "string"
      || typeof value.firebaseUid !== "string"
      || !Number.isInteger(value.sessionVersion)
    ) return null;
    return value as FirebaseSessionPayload;
  } catch {
    return null;
  }
}

function verifyGoogleSession(token: string): GoogleSessionPayload | null {
  try {
    const value = jwt.verify(token, SESSION_SECRET) as Partial<GoogleSessionPayload>;
    if (
      typeof value.userId !== "string"
      || typeof value.businessId !== "string"
      || typeof value.googleSub !== "string"
      || !Number.isInteger(value.sessionVersion)
    ) return null;
    return value as GoogleSessionPayload;
  } catch {
    return null;
  }
}

function verifySupabaseSession(token: string): SupabaseSessionPayload | null {
  try {
    const value = jwt.verify(token, SESSION_SECRET) as Partial<SupabaseSessionPayload>;
    if (
      typeof value.userId !== "string"
      || typeof value.businessId !== "string"
      || typeof value.supabaseUid !== "string"
      || !Number.isInteger(value.sessionVersion)
    ) return null;
    return value as SupabaseSessionPayload;
  } catch {
    return null;
  }
}

function verifyPhoneSession(token: string): PhoneSessionPayload | null {
  try {
    // Older mobile clients hold signed tokens with a 30-day exp. Session
    // version/status checks below are the revocation boundary for all phone JWTs.
    return jwt.verify(token, SESSION_SECRET, { ignoreExpiration: true }) as PhoneSessionPayload;
  } catch {
    return null;
  }
}

// Fixed UUID for the dev-bypass user (development only, never used in prod).
const DEV_USER_ID = "00000000-0000-0000-0000-000000000002";

// ─── requireAuth middleware ───────────────────────────────────────────────────

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const isNativeSessionExchange = isNativeWebViewSessionExchange(req);
  const hasWebViewSessionCookie = Boolean(
    (req as any).cookies?.[GOOGLE_COOKIE_NAME]
    ||
    (req as any).cookies?.[FIREBASE_COOKIE_NAME]
    || (req as any).cookies?.[SUPABASE_COOKIE_NAME]
    || (req as any).cookies?.[COOKIE_NAME],
  );

  // ── 0. Development bypass — NEVER active when NODE_ENV=production ──────────
  if (
    process.env.NODE_ENV !== "production"
    && process.env.DEV_AUTH_BYPASS === "true"
    && !isNativeSessionExchange
    && !hasWebViewSessionCookie
  ) {
    try {
      // Ensure a stable dev user exists (idempotent, uses fixed UUID).
      await db
        .insert(appUsersTable)
        .ignore()
        .values({ id: DEV_USER_ID, businessId: SEED_BUSINESS_ID, role: "owner" });
      await db
        .insert(userBusinessesTable)
        .ignore()
        .values({ userId: DEV_USER_ID, businessId: SEED_BUSINESS_ID });
      const [devUser] = await db.select().from(appUsersTable)
        .where(eq(appUsersTable.id, DEV_USER_ID)).limit(1);
      if (!devUser || devUser.status !== "active") {
        res.status(403).json({ error: "Account suspended" });
        return;
      }
      const businessId = await resolveBusinessId(devUser, req);
      if (!businessId) {
        res.status(403).json({ error: "Business access denied" });
        return;
      }
      (req as AuthenticatedRequest).userId = DEV_USER_ID;
      (req as AuthenticatedRequest).businessId = businessId;
      (req as AuthenticatedRequest).role = devUser.role;
      (req as AuthenticatedRequest).status = "active";
      (req as AuthenticatedRequest).authMethod = "dev";
      return next();
    } catch (err) {
      req.log?.warn({ err }, "[requireAuth] Dev bypass setup failed; falling through to real auth");
      // Fall through to real auth if the bypass setup fails.
    }
  }

  // ── Try persistent Google Identity Services browser session ──
  const googleCookie = isNativeSessionExchange ? undefined : (req as any).cookies?.[GOOGLE_COOKIE_NAME];
  if (googleCookie) {
    const payload = verifyGoogleSession(googleCookie);
    if (payload) {
      const [user] = await db.select().from(appUsersTable)
        .where(eq(appUsersTable.id, payload.userId)).limit(1);
      if (
        !user
        || user.status !== "active"
        || user.workerAccessDeletedAt
        || user.googleSub !== payload.googleSub
        || user.phoneSessionVersion !== payload.sessionVersion
      ) {
        clearGoogleSession(res);
        res.status(401).json({ error: "Invalid or revoked session" });
        return;
      }
      const businessId = await resolveBusinessId(user, req);
      if (!businessId) {
        res.status(403).json({ error: "Business access denied" });
        return;
      }
      issueGoogleSession(res, { ...payload, businessId });
      const authReq = req as AuthenticatedRequest;
      authReq.userId = user.id;
      authReq.businessId = businessId;
      authReq.role = user.role;
      authReq.status = user.status;
      authReq.authMethod = "google";
      authReq.verifiedEmail = user.verifiedEmail ?? undefined;
      return next();
    }
    clearGoogleSession(res);
  }

  // ── Try persistent Firebase-backed browser session ──
  // A native phone request explicitly supplies its securely stored credential.
  // Do not let an old WebView cookie shadow that valid bearer after app resume.
  const firebaseCookie = isNativeSessionExchange ? undefined : (req as any).cookies?.[FIREBASE_COOKIE_NAME];
  if (firebaseCookie) {
    const payload = verifyFirebaseSession(firebaseCookie);
    if (payload) {
      const [user] = await db.select().from(appUsersTable)
        .where(eq(appUsersTable.id, payload.userId)).limit(1);
      if (
        !user
        || user.status !== "active"
        || user.workerAccessDeletedAt
        || user.firebaseUid !== payload.firebaseUid
        || user.phoneSessionVersion !== payload.sessionVersion
      ) {
        clearFirebaseSession(res);
        res.status(401).json({ error: "Invalid or revoked session" });
        return;
      }
      const businessId = await resolveBusinessId(user, req);
      if (!businessId) {
        res.status(403).json({ error: "Business access denied" });
        return;
      }
      issueFirebaseSession(res, { ...payload, businessId });
      const authReq = req as AuthenticatedRequest;
      authReq.userId = user.id;
      authReq.businessId = businessId;
      authReq.role = user.role;
      authReq.status = user.status;
      authReq.authMethod = "firebase";
      authReq.verifiedEmail = user.verifiedEmail ?? undefined;
      return next();
    }
    clearFirebaseSession(res);
  }

  // ── Try persistent Supabase-backed browser session ──
  const supabaseCookie = isNativeSessionExchange ? undefined : (req as any).cookies?.[SUPABASE_COOKIE_NAME];
  if (supabaseCookie) {
    const payload = verifySupabaseSession(supabaseCookie);
    if (payload) {
      const [user] = await db.select().from(appUsersTable)
        .where(eq(appUsersTable.id, payload.userId)).limit(1);
      if (
        !user
        || user.status !== "active"
        || user.workerAccessDeletedAt
        || user.supabaseUid !== payload.supabaseUid
        || user.phoneSessionVersion !== payload.sessionVersion
      ) {
        clearSupabaseSession(res);
        res.status(401).json({ error: "Invalid or revoked session" });
        return;
      }
      const businessId = await resolveBusinessId(user, req);
      if (!businessId) {
        res.status(403).json({ error: "Business access denied" });
        return;
      }
      issueSupabaseSession(res, { ...payload, businessId });
      const authReq = req as AuthenticatedRequest;
      authReq.userId = user.id;
      authReq.businessId = businessId;
      authReq.role = user.role;
      authReq.status = user.status;
      authReq.authMethod = "supabase";
      authReq.verifiedEmail = user.verifiedEmail ?? undefined;
      return next();
    }
    clearSupabaseSession(res);
  }

  // ── 3. Try phone session cookie ──
  const cookieToken = isNativeSessionExchange ? undefined : (req as any).cookies?.[COOKIE_NAME];
  const bearerHeader = req.headers.authorization;
  const bearerToken = bearerHeader?.startsWith("Bearer ") ? bearerHeader.slice(7) : undefined;
  if (cookieToken || bearerToken) {
    const token = cookieToken || bearerToken!;
    const payload = verifyPhoneSession(token);
    if (payload) {
      const [user] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, payload.userId)).limit(1);
       if (user?.workerAccessDeletedAt) {
         clearPhoneSession(res);
         res.status(403).json({
           error: "Staff access removed. Ask the owner for a new invitation.",
           code: "STAFF_ACCESS_REVOKED",
         });
         return;
       }
       if (!user || user.status !== "active" || user.phone !== payload.phone ||
          user.phoneSessionVersion !== payload.sessionVersion) {
        res.status(401).json({ error: "Invalid or revoked session" });
        return;
      }
      const businessId = await resolveBusinessId(user, req);
      if (!businessId) {
        res.status(403).json({ error: "Business access denied" });
        return;
      }
      if (cookieToken) issuePhoneSession(res, payload);
      (req as AuthenticatedRequest).userId = user.id;
      (req as AuthenticatedRequest).businessId = businessId;
      (req as AuthenticatedRequest).role = user.role;
      (req as AuthenticatedRequest).status = user.status;
      (req as AuthenticatedRequest).authMethod = "phone";
      (req as AuthenticatedRequest).phone = user.phone ?? undefined;
      return next();
    }
  }

  res.status(401).json({ error: "Unauthorized" });
}

