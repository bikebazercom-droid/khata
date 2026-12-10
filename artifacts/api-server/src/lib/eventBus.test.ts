import { describe, expect, it, vi } from "vitest";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(() => ({
    from: () => ({
      orderBy: () => ({
        limit: async () => [],
      }),
      where: () => ({
        orderBy: () => ({
          limit: async () => [],
        }),
      }),
    }),
  })),
  insert: vi.fn(() => ({
    values: vi.fn(() => Promise.resolve()),
  })),
  delete: vi.fn(() => ({
    where: vi.fn(() => Promise.resolve()),
  })),
}));

vi.mock("@workspace/db", () => ({
  db: mockDb,
  realtimeEventsTable: {
    id: "id",
    businessId: "business_id",
    publisherId: "publisher_id",
    createdAt: "created_at",
  },
}));

import { broadcast, subscribe } from "./eventBus";
import { isDuplicateKeyError } from "./mysqlHelpers";

describe("MySQL eventBus and helpers", () => {
  it("delivers in-process events immediately to subscribers of the same business only", () => {
    const bizAEvents: unknown[] = [];
    const bizBEvents: unknown[] = [];
    const readyA = vi.fn();
    const readyB = vi.fn();

    const unsubA = subscribe("biz-a", (event) => bizAEvents.push(event), {
      ready: readyA,
      failed: vi.fn(),
    });
    const unsubB = subscribe("biz-b", (event) => bizBEvents.push(event), {
      ready: readyB,
      failed: vi.fn(),
    });

    try {
      expect(readyA).toHaveBeenCalledTimes(1);
      expect(readyB).toHaveBeenCalledTimes(1);

      broadcast("biz-a", {
        type: "ledger.created",
        payload: { partyId: "party-1" },
      });

      expect(bizAEvents).toEqual([
        { type: "ledger.created", payload: { partyId: "party-1" } },
      ]);
      expect(bizBEvents).toEqual([]);
      expect(mockDb.insert).toHaveBeenCalled();
    } finally {
      unsubA();
      unsubB();
    }
  });

  it("recognizes MySQL ER_DUP_ENTRY errors directly and via cause chains", () => {
    expect(isDuplicateKeyError({ code: "ER_DUP_ENTRY" })).toBe(true);
    expect(isDuplicateKeyError({ errno: 1062 })).toBe(true);
    expect(isDuplicateKeyError({ cause: { code: "ER_DUP_ENTRY", errno: 1062 } })).toBe(true);
    expect(isDuplicateKeyError({ code: "ER_NO_SUCH_TABLE", errno: 1146 })).toBe(false);
    expect(isDuplicateKeyError(null)).toBe(false);
  });
});
