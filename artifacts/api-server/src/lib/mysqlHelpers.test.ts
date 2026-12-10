import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  events: [] as string[],
  lockAcquiredResult: 1 as number | null,
  releasedConnection: false,
}));

const fakeConnection = vi.hoisted(() => ({
  query: vi.fn(async (sql: string) => {
    const trimmed = sql.trim();
    if (trimmed.startsWith("SELECT GET_LOCK")) {
      state.events.push("GET_LOCK");
      return [[{ acquired: state.lockAcquiredResult }]];
    }
    if (trimmed.startsWith("SELECT RELEASE_LOCK")) {
      state.events.push("RELEASE_LOCK");
      return [[{ released: 1 }]];
    }
    state.events.push(trimmed);
    return [[]];
  }),
  release: vi.fn(() => {
    state.events.push("RELEASE_CONN");
    state.releasedConnection = true;
  }),
}));

vi.mock("@workspace/db", () => ({
  db: {},
  pool: {
    getConnection: vi.fn(async () => {
      state.events.push("GET_CONN");
      return fakeConnection;
    }),
  },
}));

vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() => ({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      state.events.push("BEGIN");
      try {
        const res = await fn({ __tx: true });
        state.events.push("COMMIT");
        return res;
      } catch (err) {
        state.events.push("ROLLBACK");
        throw err;
      }
    },
  })),
}));

import { withLockedMysqlTransaction } from "./mysqlHelpers";

describe("withLockedMysqlTransaction", () => {
  beforeEach(() => {
    state.events = [];
    state.lockAcquiredResult = 1;
    state.releasedConnection = false;
  });

  it("acquires GET_LOCK before BEGIN and releases RELEASE_LOCK only after COMMIT", async () => {
    const value = await withLockedMysqlTransaction("phone:+8801700000000", async () => {
      state.events.push("WORK");
      return "ok";
    });

    expect(value).toBe("ok");
    expect(state.events).toEqual([
      "GET_CONN",
      "GET_LOCK",
      "BEGIN",
      "WORK",
      "COMMIT",
      "RELEASE_LOCK",
      "RELEASE_CONN",
    ]);
  });

  it("releases RELEASE_LOCK only after ROLLBACK when the transaction fails", async () => {
    await expect(
      withLockedMysqlTransaction("phone:+8801700000001", async () => {
        state.events.push("WORK");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    expect(state.events).toEqual([
      "GET_CONN",
      "GET_LOCK",
      "BEGIN",
      "WORK",
      "ROLLBACK",
      "RELEASE_LOCK",
      "RELEASE_CONN",
    ]);
  });

  it("throws and releases the connection without starting a transaction when GET_LOCK fails", async () => {
    state.lockAcquiredResult = 0;

    await expect(
      withLockedMysqlTransaction("phone:+8801700000002", async () => {
        state.events.push("WORK");
        return "unreachable";
      }),
    ).rejects.toThrow(/Could not acquire MySQL advisory lock/);

    expect(state.events).toEqual([
      "GET_CONN",
      "GET_LOCK",
      "RELEASE_CONN",
    ]);
  });
});
