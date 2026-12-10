import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  appUsersTable, businessesTable, db, userBusinessesTable,
} from "@workspace/db";
import {
  FIREBASE_SESSION_COOKIE_MAX_AGE_MS,
  PHONE_SESSION_COOKIE_MAX_AGE_MS,
  requireAuth,
} from "../middlewares/requireAuth";
import authRouter from "./auth";

describe("phone session logout", () => {
  let businessId: string;
  let userId: string;
  let phone: string;
  let token: string;

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(authRouter);
  app.post("/test-entry", requireAuth, (_req, res) => {
    res.status(201).json({ saved: true });
  });

  beforeAll(async () => {
    phone = `+88017${Math.floor(Math.random() * 100_000_000).toString().padStart(8, "0")}`;
    businessId = randomUUID();
    await db.insert(businessesTable).values({ id: businessId, name: "Phone logout test" });
    userId = randomUUID();
    await db.insert(appUsersTable).values({ id: userId, businessId, phone, role: "staff" });
    await db.insert(userBusinessesTable).values({ businessId, userId });
    token = jwt.sign({ userId, businessId, phone, sessionVersion: 0 }, process.env.SESSION_SECRET!);
  });

  afterAll(async () => {
    if (!userId) return;
    await db.delete(userBusinessesTable).where(eq(userBusinessesTable.userId, userId));
    await db.delete(appUsersTable).where(eq(appUsersTable.id, userId));
    await db.delete(businessesTable).where(eq(businessesTable.id, businessId));
  });

  it("keeps phone sessions valid across browser restarts and renews the persistent cookie", async () => {
    expect(jwt.decode(token)).not.toHaveProperty("exp");

    const firstOpen = await request(app).get("/auth/me")
      .set("Cookie", `phone_session=${token}`);
    expect(firstOpen.status, firstOpen.text).toBe(200);

    const rawCookies = firstOpen.headers["set-cookie"];
    const cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    const cookie = cookies
      .find((value) => value.startsWith("phone_session="));
    expect(cookie).toContain(`Max-Age=${PHONE_SESSION_COOKIE_MAX_AGE_MS / 1000}`);
    expect(cookie).toContain("HttpOnly");

    const refreshedToken = cookie?.split(";")[0]?.slice("phone_session=".length);
    expect(refreshedToken).toBeTruthy();
    expect(jwt.decode(refreshedToken!)).not.toHaveProperty("exp");

    // A fresh request with the saved cookie models reopening the browser.
    const reopened = await request(app).get("/auth/me")
      .set("Cookie", `phone_session=${refreshedToken}`);
    expect(reopened.status, reopened.text).toBe(200);
  });

  it("exchanges a native phone bearer for the existing persistent WebView cookie", async () => {
    const response = await request(app).get("/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .set("x-banglakhata-native-session", "1");
    expect(response.status, response.text).toBe(200);
    const rawCookies = response.headers["set-cookie"];
    const cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    const cookie = cookies.find((value) => value.startsWith("phone_session="));
    expect(cookie).toContain(`Max-Age=${PHONE_SESSION_COOKIE_MAX_AGE_MS / 1000}`);
    expect(cookie).toContain("HttpOnly");
    const webViewSession = await request(app).get("/auth/me")
      .set("Cookie", cookie!.split(";")[0]!);
    expect(webViewSession.status, webViewSession.text).toBe(200);
    expect(webViewSession.body.authMethod).toBe("phone");
  });

  it("accepts native entry requests without cookies and with stale cookies after app resume", async () => {
    const staleToken = jwt.sign({
      userId, businessId, phone, sessionVersion: -1,
    }, process.env.SESSION_SECRET!);
    for (const cookie of ["", `phone_session=${staleToken}`,
      `firebase_session=${staleToken}; supabase_session=${staleToken}`]) {
      const req = request(app).post("/test-entry")
        .set("Authorization", `Bearer ${token}`)
        .set("x-banglakhata-native-session", "1");
      if (cookie) req.set("Cookie", cookie);
      const response = await req.send({ amount: 100 });
      expect(response.status, response.text).toBe(201);
    }
    const forged = await request(app).post("/test-entry")
      .set("Authorization", "Bearer forged-token")
      .set("x-banglakhata-native-session", "1")
      .set("Cookie", `phone_session=${token}`);
    expect(forged.status).toBe(401);
  });

  it("revokes a copied mobile bearer token and records the explicit logout", async () => {
    const before = await request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
    expect(before.status, before.text).toBe(200);
    expect(before.headers["cache-control"]).toContain("no-store");

    const logout = await request(app).post("/auth/phone/logout")
      .set("Authorization", `Bearer ${token}`)
      .set("x-banglakhata-native-session", "1")
      .set("Cookie", "phone_session=stale-webview-cookie");
    expect(logout.status).toBe(200);
    const [user] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, userId));
    expect(user?.phoneSessionVersion).toBe(1);
    expect(user?.lastLogout).toBeInstanceOf(Date);

    const replay = await request(app).get("/auth/me").set("Authorization", `Bearer ${token}`);
    expect(replay.status).toBe(401);
    expect(replay.headers["cache-control"]).toContain("no-store");
    const again = await request(app).post("/auth/phone/logout").set("Authorization", `Bearer ${token}`);
    expect(again.status).toBe(200);
    const [afterRetry] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, userId));
    expect(afterRetry?.phoneSessionVersion).toBe(1);
  });

  it("preserves the mobile credential if the server cannot confirm revocation", async () => {
    const [user] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, userId));
    const storedToken = jwt.sign({
      userId, businessId, phone, sessionVersion: user!.phoneSessionVersion,
    }, process.env.SESSION_SECRET!);
    const failingQuery = vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("Test database outage");
    });
    try {
      const result = await request(app).post("/auth/phone/logout")
        .set("Authorization", `Bearer ${storedToken}`);
      expect(result.status).toBe(500);
    } finally {
      failingQuery.mockRestore();
    }
    const [afterFailure] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, userId));
    expect(afterFailure?.phoneSessionVersion).toBe(user!.phoneSessionVersion);
    const stillValid = await request(app).get("/auth/me").set("Authorization", `Bearer ${storedToken}`);
    expect(stillValid.status).toBe(200);
  });

  it("migrates old expired phone tokens while keeping explicit logout revocation", async () => {
    const [user] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, userId));
    const legacyToken = jwt.sign({
      userId, businessId, phone, sessionVersion: user!.phoneSessionVersion,
    }, process.env.SESSION_SECRET!, { expiresIn: -1 });
    expect(jwt.decode(legacyToken)).toHaveProperty("exp");

    const mobileSession = await request(app).get("/auth/me")
      .set("Authorization", `Bearer ${legacyToken}`);
    expect(mobileSession.status, mobileSession.text).toBe(200);

    const browserSession = await request(app).get("/auth/me")
      .set("Cookie", `phone_session=${legacyToken}`);
    expect(browserSession.status, browserSession.text).toBe(200);
    const rawCookies = browserSession.headers["set-cookie"];
    const cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    const refreshedCookie = cookies.find((value) => value.startsWith("phone_session="));
    const refreshedToken = refreshedCookie?.split(";")[0]?.slice("phone_session=".length);
    expect(refreshedToken).toBeTruthy();
    expect(jwt.decode(refreshedToken!)).not.toHaveProperty("exp");

    const logout = await request(app).post("/auth/phone/logout")
      .set("Authorization", `Bearer ${legacyToken}`);
    expect(logout.status).toBe(200);
    const replay = await request(app).get("/auth/me")
      .set("Authorization", `Bearer ${legacyToken}`);
    expect(replay.status).toBe(401);
  });

});