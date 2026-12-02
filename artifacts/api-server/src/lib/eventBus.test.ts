import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  callbacks: {} as Record<string, (event: unknown) => void>,
  query: vi.fn().mockResolvedValue({}),
}));
vi.mock("@workspace/db", () => ({ pool: { query: state.query } }));
vi.mock("./logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("pg", () => ({
  default: {
    Client: class {
      connect = vi.fn().mockResolvedValue(undefined);
      query = vi.fn().mockResolvedValue({});
      on(name: string, handler: (event: unknown) => void) { state.callbacks[name] = handler; }
    },
  },
}));

afterEach(() => {
  vi.resetModules();
  state.query.mockReset().mockResolvedValue({});
  state.callbacks = {};
});

describe("committed ledger event delivery", () => {
  it("delivers locally before NOTIFY finishes and does not echo it twice", async () => {
    const { subscribe, broadcast } = await import("./eventBus");
    const ready = vi.fn();
    const handler = vi.fn();
    const otherBook = vi.fn();
    const stop = subscribe("book-a", handler, { ready, failed: vi.fn() });
    const stopOther = subscribe("book-b", otherBook);
    await vi.waitFor(() => expect(ready).toHaveBeenCalled());
    state.query.mockReturnValue(new Promise(() => {}));
    const event = { type: "ledger.created" as const, payload: { partyId: "source" } };
    broadcast("book-a", event);
    expect(handler).toHaveBeenCalledExactlyOnceWith(event);
    expect(otherBook).not.toHaveBeenCalled();
    const payload = state.query.mock.calls[0]![1][1];
    state.callbacks.notification!({ payload });
    expect(handler).toHaveBeenCalledTimes(1);
    state.callbacks.notification!({
      payload: JSON.stringify({ businessId: "book-a", event, publisherId: "another-process" }),
    });
    expect(handler).toHaveBeenCalledTimes(2);
    stop(); stopOther();
  });

  it("does not lose a local adjustment event if database NOTIFY fails", async () => {
    const { subscribe, broadcast } = await import("./eventBus");
    const source = vi.fn();
    const stop = subscribe("book-a", source);
    state.query.mockRejectedValue(new Error("temporary database listener outage"));
    broadcast("book-a", { type: "ledger.updated", payload: { partyId: "target" } });
    expect(source).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    stop();
  });
});
