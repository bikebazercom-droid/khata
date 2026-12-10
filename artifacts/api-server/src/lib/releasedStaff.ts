import { randomUUID } from "node:crypto";
import { and, eq, or, sql } from "drizzle-orm";
import {
  appUsersTable, businessesTable, businessSettingsTable, db,
  userBusinessesTable, workerInvitesTable, workerPartyAssignmentsTable,
} from "@workspace/db";

/**
 * Called only after fresh OTP/provider verification, never from requireAuth.
 * Keep the user id for historical entry attribution, but never retain a grant
 * to the former employer's book or renew one of its old session versions.
 */
export async function createPersonalBookForRemovedStaff(
  user: typeof appUsersTable.$inferSelect,
  provider: { firebaseUid?: string; googleSub?: string; supabaseUid?: string } = {},
): Promise<typeof appUsersTable.$inferSelect> {
  if (user.role !== "staff" || !user.workerAccessDeletedAt) return user;
  return db.transaction(async (tx) => {
    // Same business -> user lock order as owner removal/invitation claiming.
    await tx.select({ id: businessesTable.id }).from(businessesTable)
      .where(eq(businessesTable.id, user.businessId)).for("update");
    const [current] = await tx.select().from(appUsersTable)
      .where(eq(appUsersTable.id, user.id)).for("update").limit(1);
    if (!current) throw new Error("Removed staff identity no longer exists");
    if (current.role !== "staff" || !current.workerAccessDeletedAt) return current;
    // A concurrent explicit reinvitation takes precedence. Its normal verified
    // claim path can complete on retry; do not strand it on a different book.
    const identities = [
      ...(current.phone ? [eq(workerInvitesTable.phone, current.phone)] : []),
      ...(current.verifiedEmail ? [eq(workerInvitesTable.email, current.verifiedEmail)] : []),
    ];
    if (identities.length) {
      const [pending] = await tx.select({ id: workerInvitesTable.id }).from(workerInvitesTable)
        .where(and(eq(workerInvitesTable.status, "pending"), or(...identities))).limit(1);
      if (pending) return current;
    }
    // An empty name is the existing first-book onboarding marker. A released
    // worker must choose their own company name, not inherit a default.
    const name = "";
    const bookId = randomUUID();
    await tx.insert(businessesTable).values({ id: bookId, name });
    await tx.insert(businessSettingsTable).values({ id: randomUUID(), businessId: bookId, storeName: name });
    await tx.delete(workerPartyAssignmentsTable).where(eq(workerPartyAssignmentsTable.userId, current.id));
    await tx.delete(userBusinessesTable).where(eq(userBusinessesTable.userId, current.id));
    await tx.insert(userBusinessesTable).values({ userId: current.id, businessId: bookId });
    await tx.update(appUsersTable).set({
      ...provider,
      businessId: bookId,
      role: "owner",
      status: "active",
      workerAccessDeletedAt: null,
      adjustmentPartyIds: [],
      phoneSessionVersion: sql`${appUsersTable.phoneSessionVersion} + 1`,
    }).where(eq(appUsersTable.id, current.id));
    const [owner] = await tx.select().from(appUsersTable).where(eq(appUsersTable.id, current.id)).limit(1);
    return owner!;
  });
}
