import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import { db, notificationsTable, ownerPushTokensTable } from "@workspace/db";
import {
  ListNotificationsResponse,
  MarkAllNotificationsReadResponse,
  MarkNotificationReadParams,
  MarkNotificationReadResponse,
  DeleteNotificationsBody,
  DeleteNotificationsResponse,
  RegisterOwnerPushTokenBody,
  RemoveOwnerPushTokenBody,
} from "@workspace/api-zod";
import { type AuthenticatedRequest } from "../middlewares/requireAuth";
import { broadcast } from "../lib/eventBus";

const router: IRouter = Router();

function serializeNotification(notification: {
  createdAt: Date;
  readAt: Date | null;
  [key: string]: unknown;
}) {
  return {
    ...notification,
    createdAt: notification.createdAt.toISOString(),
    readAt: notification.readAt?.toISOString() ?? null,
  };
}

function requireOwner(req: Request, res: Response): AuthenticatedRequest | null {
  const auth = req as unknown as AuthenticatedRequest;
  if (auth.role !== "owner") {
    res.status(403).json({ error: "Owner access required" });
    return null;
  }
  return auth;
}

router.get("/notifications", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;

  const notifications = await db
    .select()
    .from(notificationsTable)
    .where(and(
      eq(notificationsTable.businessId, auth.businessId),
      eq(notificationsTable.recipientUserId, auth.userId),
    ))
    .orderBy(desc(notificationsTable.createdAt))
    .limit(40);

  res.json(ListNotificationsResponse.parse(notifications.map(serializeNotification)));
});

router.post("/notifications/:notificationId/read", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;

  const params = MarkNotificationReadParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const readAt = new Date();
  await db
    .update(notificationsTable)
    .set({ readAt })
    .where(and(
      eq(notificationsTable.id, params.data.notificationId),
      eq(notificationsTable.businessId, auth.businessId),
      eq(notificationsTable.recipientUserId, auth.userId),
    ));
  const [notification] = await db
    .select()
    .from(notificationsTable)
    .where(and(
      eq(notificationsTable.id, params.data.notificationId),
      eq(notificationsTable.businessId, auth.businessId),
      eq(notificationsTable.recipientUserId, auth.userId),
    ))
    .limit(1);
  if (!notification) {
    res.status(404).json({ error: "Notification not found" });
    return;
  }
  broadcast(auth.businessId, {
    type: "notification.updated",
    payload: { recipientUserId: auth.userId },
  });
  res.json(MarkNotificationReadResponse.parse(serializeNotification(notification)));
});

router.post("/notifications/read-all", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;

  const [updateResult] = await db
    .update(notificationsTable)
    .set({ readAt: new Date() })
    .where(and(
      eq(notificationsTable.businessId, auth.businessId),
      eq(notificationsTable.recipientUserId, auth.userId),
      isNull(notificationsTable.readAt),
    ));
  const updatedCount = updateResult.affectedRows ?? 0;
  if (updatedCount > 0) {
    broadcast(auth.businessId, {
      type: "notification.updated",
      payload: { recipientUserId: auth.userId },
    });
  }
  res.json(MarkAllNotificationsReadResponse.parse({ updatedCount }));
});

router.delete("/notifications", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;
  const parsed = DeleteNotificationsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const filters = [
    eq(notificationsTable.businessId, auth.businessId),
    eq(notificationsTable.recipientUserId, auth.userId),
  ];
  if (parsed.data.notificationIds.length > 0) {
    filters.push(inArray(notificationsTable.id, parsed.data.notificationIds));
  }
  const [deleteResult] = await db.delete(notificationsTable).where(and(...filters));
  const deletedCount = deleteResult.affectedRows ?? 0;
  if (deletedCount > 0) {
    broadcast(auth.businessId, {
      type: "notification.updated",
      payload: { recipientUserId: auth.userId },
    });
  }
  res.json(DeleteNotificationsResponse.parse({ deletedCount }));
});

router.post("/notifications/push-token", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;

  const parsed = RegisterOwnerPushTokenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!/^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(parsed.data.token)) {
    res.status(400).json({ error: "Invalid Expo push token" });
    return;
  }

  const now = new Date();
  await db
    .insert(ownerPushTokensTable)
    .values({
      userId: auth.userId,
      token: parsed.data.token,
      platform: parsed.data.platform,
      updatedAt: now,
    })
    .onDuplicateKeyUpdate({
      set: {
        userId: auth.userId,
        platform: parsed.data.platform,
        updatedAt: now,
      },
    });
  res.status(204).end();
});

router.delete("/notifications/push-token", async (req, res): Promise<void> => {
  const auth = requireOwner(req, res);
  if (!auth) return;

  const parsed = RemoveOwnerPushTokenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await db.delete(ownerPushTokensTable).where(and(
    eq(ownerPushTokensTable.userId, auth.userId),
    eq(ownerPushTokensTable.token, parsed.data.token),
  ));
  res.status(204).end();
});

export default router;
