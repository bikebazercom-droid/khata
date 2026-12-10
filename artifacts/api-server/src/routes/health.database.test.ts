import { createServer } from "node:net";
import express from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { pool, readinessDb, readinessPool } from "@workspace/db";
import * as schema from "@workspace/db/schema";
import { sql } from "drizzle-orm";
import healthRouter, { createHealthRouter } from "./health";
import { createApiRouter } from "./index";

const app = express();
app.use("/api", healthRouter);

afterAll(async () => {
  await readinessPool.end();
});

describe("readiness MySQL pool integration", () => {
  it("keeps liveness and working readiness public through the API router", async () => {
    const apiApp = express();
    apiApp.use("/api", createApiRouter());

    await request(apiApp)
      .get("/api/healthz")
      .expect(200, { status: "ok" });

    await request(apiApp)
      .get("/api/readyz")
      .expect(200, { status: "ready" });
  });

  it("keeps failed readiness public through the API router", async () => {
    const failingApiApp = express();
    const failingHealthRouter = createHealthRouter(() =>
      Promise.reject(new Error("database unavailable")),
    );
    failingApiApp.use("/api", createApiRouter(failingHealthRouter));

    await request(failingApiApp)
      .get("/api/healthz")
      .expect(200, { status: "ok" });

    const response = await request(failingApiApp)
      .get("/api/readyz")
      .expect(503, { status: "not_ready" });

    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it(
    "bounds a stalled MySQL handshake and shares the in-flight connection attempt",
    async () => {
      let connectionAttempts = 0;
      const sockets = new Set<import("node:net").Socket>();
      const stalledServer = createServer((socket) => {
        connectionAttempts += 1;
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        // Accept TCP, but never send MySQL's handshake greeting.
      });

      await new Promise<void>((resolve, reject) => {
        stalledServer.once("error", reject);
        stalledServer.listen(0, "127.0.0.1", () => {
          stalledServer.off("error", reject);
          resolve();
        });
      });

      const address = stalledServer.address();
      if (!address || typeof address === "string") {
        throw new Error("Failed to bind stalled MySQL test endpoint");
      }

      const stalledPool = mysql.createPool({
        host: "127.0.0.1",
        port: address.port,
        user: "readiness_test",
        password: "readiness_test",
        database: "readiness_test",
        connectionLimit: 1,
        connectTimeout: 2_000,
      });

      try {
        let probeDb = drizzle(stalledPool, { schema, mode: "default" });
        const probeApp = express();
        probeApp.use(
          "/api",
          createHealthRouter(() => probeDb.execute(sql`select 1`)),
        );

        const startedAt = Date.now();
        const responses = await Promise.all(
          Array.from({ length: 5 }, () =>
            request(probeApp).get("/api/readyz"),
          ),
        );

        expect(Date.now() - startedAt).toBeLessThan(1_500);
        for (const response of responses) {
          expect(response.status).toBe(503);
          expect(response.body).toEqual({ status: "not_ready" });
        }
        expect(connectionAttempts).toBe(1);

        const [rows] = await pool.query("select 1 as ok");
        expect((rows as Array<{ ok: number }>)[0]?.ok).toBe(1);

        await new Promise((resolve) => setTimeout(resolve, 1_100));
        expect(connectionAttempts).toBe(1);

        probeDb = readinessDb;
        await request(probeApp)
          .get("/api/readyz")
          .expect(200, { status: "ready" });
      } finally {
        for (const socket of sockets) socket.destroy();
        await stalledPool.end();
        await new Promise<void>((resolve, reject) => {
          stalledServer.close((error) => {
            if (error) reject(error);
            else resolve();
          });
        });
      }
    },
    10_000,
  );
});
