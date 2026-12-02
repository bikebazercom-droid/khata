import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Snapshot = { key: string; actorId: string; businessId: string };
const snapshots = new Map<string, Snapshot>();
beforeEach(() => {
  vi.resetModules();
  snapshots.clear();
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {};
      request.result = {
        transaction: () => {
          const tx: { oncomplete?: () => void; objectStore?: () => unknown } = {};
          tx.objectStore = () => ({
            getAll: () => {
              const read: { result: Snapshot[]; onsuccess?: () => void } = { result: [...snapshots.values()] };
              queueMicrotask(() => { read.onsuccess?.(); queueMicrotask(() => tx.oncomplete?.()); });
              return read;
            },
            put: (snapshot: Snapshot) => {
              snapshots.set(snapshot.key, snapshot);
              queueMicrotask(() => tx.oncomplete?.());
            },
            delete: (key: string) => snapshots.delete(key),
          });
          return tx;
        },
      };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('revoked ledger cache cleanup', () => {
  it('erases only the removed employer book, not private or other-user cached books', async () => {
    const cache = await import('./queryPersister');
    snapshots.set('removed', { key: 'removed', actorId: 'staff', businessId: 'employer' });
    snapshots.set('personal', { key: 'personal', actorId: 'staff', businessId: 'personal' });
    snapshots.set('other', { key: 'other', actorId: 'other', businessId: 'employer' });
    await cache.clearPersistedQueries('staff', 'employer');
    expect([...snapshots.keys()]).toEqual(['personal', 'other']);
  });

  it('does not recreate a revoked cache when a late query finishes', async () => {
    const cache = await import('./queryPersister');
    const client = new QueryClient();
    const stop = cache.persistCache(client);
    cache.setQueryPersistenceScope('staff', 'employer');
    await cache.clearPersistedQueries('staff', 'employer');
    client.setQueryData(['/api/parties', { activeBusinessId: 'employer' }], [{ id: 'private-party' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(snapshots.size).toBe(0);
    stop();
  });

  it('rejects a queued persistence callback after the authorization scope changes', async () => {
    const cache = await import('./queryPersister');
    const client = new QueryClient();
    const stop = cache.persistCache(client);
    cache.setQueryPersistenceScope('staff', 'employer');
    client.setQueryData(['/api/parties', { activeBusinessId: 'employer' }], [{ id: 'private-party' }]);
    cache.setQueryPersistenceScope('staff', 'personal');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(snapshots.size).toBe(0);
    client.setQueryData(['/api/parties', { activeBusinessId: 'personal' }], []);
    await vi.waitFor(() => expect(snapshots.size).toBe(1));
    expect([...snapshots.values()][0]!.businessId).toBe('personal');
    stop();
  });
});
