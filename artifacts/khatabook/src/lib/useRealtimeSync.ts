/**
 * useRealtimeSync — subscribes to the server's SSE event channel and
 * invalidates the relevant React Query caches when a remote device writes.
 *
 * ─── Design goals ─────────────────────────────────────────────────────────
 *
 * ZERO SPINNERS
 *   invalidateQueries() triggers background refetches only. React Query
 *   serves the cached value while the fresh data loads — the UI never
 *   shows a loading state for server-push updates.
 *
 * TARGETED INVALIDATION
 *   Each event type invalidates only the queries that are actually affected,
 *   keeping unnecessary network traffic to a minimum. The `connected` event
 *   (fired on every (re)connect) performs a full sweep to catch any events
 *   that were missed during a disconnect.
 *
 * DEBOUNCED OFFLINE DETECTION
 *   SSE fires `error` on every brief TCP hiccup — internet cell drops,
 *   proxy resets, laptop lid-close — even when the connection restores in
 *   milliseconds. Marking the UI "offline" on the first error would cause
 *   the badge to flicker constantly. Instead we start a 3-second grace
 *   timer; if the SSE reconnects (fires `connected`) before the timer
 *   fires, we cancel it and the badge never changes. Only a sustained
 *   disconnect triggers the offline state.
 *
 * MULTI-TRIGGER RESYNC
 *   Three independent triggers perform a background sync:
 *   1. SSE `connected` event — fires on every successful (re)connection.
 *   2. Browser `online` event — fires the moment the device regains a
 *      network interface. Acts as a safety net when SSE takes time to
 *      reconnect (keeps cache current even before the SSE handshake).
 *   3. `visibilitychange` — fires when the user switches back to the tab.
 *      Browsers aggressively throttle or suspend SSE connections for
 *      background tabs. If the tab was hidden for longer than
 *      VISIBILITY_STALE_THRESHOLD_MS, we do a full invalidation the moment
 *      it becomes visible again, regardless of SSE state.
 *
 * SELF-HEALING SSE
 *   Authenticated fetch streaming reconnects after the server's retry interval.
 *   Normal API polling provides a fallback when a proxy interrupts streaming.
 */

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createFetchEventStream } from './fetchEventStream';
import { authMeQueryKey } from './authQueryKeys';
import {
  getGetDashboardSummaryQueryKey,
  getListPartiesQueryKey,
  getGetPartyQueryKey,
  getListLedgerEntriesQueryKey,
  getGetBusinessSettingsQueryKey,
  getListGlobalLedgerEntriesQueryKey,
  getListNotificationsQueryKey,
} from '@workspace/api-client-react';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

/** How long (ms) to wait before marking the app "offline" after an SSE error. */
const OFFLINE_GRACE_MS = 3_000;

/**
 * If the tab has been hidden for longer than this (ms), perform a full
 * cache invalidation the moment it becomes visible again. The assumption
 * is that the SSE connection was suspended by the browser and any amount
 * of remote writes could have happened.
 */
const VISIBILITY_STALE_THRESHOLD_MS = 60_000;

/**
 * Opens an SSE connection to /api/events and invalidates queries when the
 * server broadcasts writes from another device.
 *
 * @param enabled - Only opens the connection when true. Pass `isAuthenticated`
 *   so we don't attempt an un-authed connection on the landing / sign-in page.
 * @param onConnectionChange - Called with `true` when the SSE connection is
 *   established and `false` when it is definitively lost (after the grace period).
 */
export function useRealtimeSync(
  enabled: boolean,
  onConnectionChange?: (isOnline: boolean) => void,
  beforeOnlineRefresh?: () => Promise<void>,
  businessId: string | null = null,
  userId?: string,
) {
  const qc = useQueryClient();
  // Stable ref so visibilitychange listener doesn't re-close over stale `qc`.
  const qcRef = useRef(qc);
  qcRef.current = qc;

  useEffect(() => {
    if (!enabled) return;

    // ── Open SSE connection ───────────────────────────────────────────────
    const es = createFetchEventStream(`${BASE}/api/events`, businessId);
    let connected = false;
    let disposed = false;
    let fallbackRunning = false;
    es.addEventListener('access.changed', () => {
      // Re-check authoritative identity; AuthCacheInvalidator removes revoked
      // book data. Permission changes also affect the owner's access directory.
      void qc.invalidateQueries({ queryKey: ['auth-me'] });
      void qc.invalidateQueries({ queryKey: ['owner-workers'] });
      void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      void qc.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      void qc.resetQueries({ predicate: (query) => {
        const path = query.queryKey[0];
        return typeof path === 'string' && /^\/api\/parties\/[^/]+/.test(path);
      } });
    });

    // ── Offline grace timer ───────────────────────────────────────────────
    let offlineTimer: ReturnType<typeof setTimeout> | null = null;

    function markOnline() {
      if (offlineTimer !== null) {
        clearTimeout(offlineTimer);
        offlineTimer = null;
      }
      onConnectionChange?.(true);
    }

    function scheduleOffline() {
      if (offlineTimer !== null) return; // timer already ticking
      offlineTimer = setTimeout(() => {
        offlineTimer = null;
        void fallbackRefresh();
      }, OFFLINE_GRACE_MS);
    }

    // ── Visibility tracking ───────────────────────────────────────────────
    let hiddenAt: number | null = null;
    let lastForegroundRefreshAt = 0;

    function refreshForegroundPartyData() {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastForegroundRefreshAt < 2_000) return;
      lastForegroundRefreshAt = now;
      // A suspended WebView may retain an apparently open but dead stream.
      // Replace it instead of waiting up to 45 seconds for its watchdog.
      es.reconnect();
      void qcRef.current.invalidateQueries({ queryKey: getListPartiesQueryKey() });
      void qcRef.current.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      // Include the open ledger, not only the home list, after app switching.
      void qcRef.current.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      void qcRef.current.invalidateQueries({
        predicate: (query) => typeof query.queryKey[0] === 'string' &&
          /^\/api\/parties\/[^/]+(?:\/ledger-entries)?$/.test(query.queryKey[0]),
      });
    }

    async function refreshAfterNetworkRestore() {
      try {
        await beforeOnlineRefresh?.();
      } catch {
        // Still refresh server data if local cache cleanup is unavailable.
      }
      await qcRef.current.invalidateQueries();
    }

    // Some hosting proxies interrupt streaming even when normal API requests
    // work. Do not confuse that with no internet or stop queued entry uploads.
    async function fallbackRefresh() {
      if (disposed || fallbackRunning || document.visibilityState === 'hidden') return;
      fallbackRunning = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch(`${BASE}/api/healthz`, {
          cache: 'no-store', signal: controller.signal,
        });
        if (!response.ok || (await response.json()).status !== 'ok') throw new Error('API unavailable');
        if (disposed) return;
        markOnline();
        window.dispatchEvent(new Event('banglakhata-connection-restored'));
        void qcRef.current.invalidateQueries();
      } catch {
        if (!disposed) onConnectionChange?.(false);
      } finally {
        clearTimeout(timeout);
        fallbackRunning = false;
      }
    }
    const fallbackTimer = window.setInterval(() => {
      if (!connected) void fallbackRefresh();
      else if (document.visibilityState !== 'hidden') {
        // Receiving "connected" or proxy heartbeat bytes does not prove the
        // database listener is still delivering writes. Reconcile active
        // ledger reads as a safety net even while the HTTP stream stays open.
        // Do not refetch auth/settings, cancel a live refetch, or replay writes.
        void qc.refetchQueries({
          type: 'active',
          predicate: (query) => {
            const path = query.queryKey[0];
            if (typeof path !== 'string') return false;
            const scope = query.queryKey.at(-1);
            if (scope && typeof scope === 'object' && 'activeBusinessId' in scope &&
                scope.activeBusinessId !== '__default_business__' &&
                scope.activeBusinessId !== (businessId ?? '__default_business__')) return false;
            return /^\/api\/(?:parties(?:\/[^/]+(?:\/ledger-entries)?)?|dashboard\/summary|ledger-entries)$/.test(path);
          },
        }, { cancelRefetch: false });
      }
    }, 3000);

    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      // Tab is now visible.
      const hiddenMs = hiddenAt !== null ? Date.now() - hiddenAt : 0;
      hiddenAt = null;

      if (hiddenMs >= VISIBILITY_STALE_THRESHOLD_MS) {
        // Potentially missed many events — full sweep.
        void qcRef.current.invalidateQueries();
      }
      // WebViews may suspend SSE while backgrounded, even for a short time.
      // Refresh party ordering immediately whenever the page returns to front.
      refreshForegroundPartyData();
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', refreshForegroundPartyData);
    window.addEventListener('pageshow', refreshForegroundPartyData);

    // ── Browser online event (backup sync trigger) ────────────────────────
    function handleBrowserOnline() {
      // The SSE will reconnect and fire `connected` momentarily, which also
      // triggers invalidateQueries. This listener is a safety net for the
      // window between the browser regaining network and the SSE handshake
      // completing — keeps the cache current as quickly as possible.
      es.reconnect();
      void refreshAfterNetworkRestore();
    }

    window.addEventListener('online', handleBrowserOnline);

    // ── SSE event handlers ────────────────────────────────────────────────

    // (Re)connect: sweep all caches to catch up on missed events.
    es.addEventListener('connected', () => {
      connected = true;
      markOnline();
      // Let the offline mutation queue resume immediately; cache cleanup and
      // fresh query reads happen alongside that independent replay.
      window.dispatchEvent(new Event('banglakhata-connection-restored'));
      void refreshAfterNetworkRestore();
    });
    es.addEventListener('sync.required', () => {
      void refreshAfterNetworkRestore();
    });

    // SSE error (dropped connection / brief blip): start grace timer.
    es.addEventListener('error', () => {
      connected = false;
      scheduleOffline();
    });

    // ─── party.created ────────────────────────────────────────────────────
    es.addEventListener('party.created', () => {
      void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
    });

    // ─── party.updated ────────────────────────────────────────────────────
    es.addEventListener('party.updated', (e: MessageEvent) => {
      try {
        const { partyId } = JSON.parse(e.data as string) as { partyId: string };
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetPartyQueryKey(partyId) });
      } catch {
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
      }
    });

    // ─── party.deleted ────────────────────────────────────────────────────
    es.addEventListener('party.deleted', (e: MessageEvent) => {
      try {
        const { partyId } = JSON.parse(e.data as string) as { partyId: string };
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetPartyQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListLedgerEntriesQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      } catch {
        void qc.invalidateQueries();
      }
    });

    // ─── ledger.created ───────────────────────────────────────────────────
    es.addEventListener('ledger.created', (e: MessageEvent) => {
      try {
        const { partyId } = JSON.parse(e.data as string) as { partyId: string };
        void qc.invalidateQueries({ queryKey: getGetPartyQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListLedgerEntriesQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
        void qc.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      } catch {
        void qc.invalidateQueries();
      }
    });

    // ─── notification.created ────────────────────────────────────────────
    // The server sends this event only to the owner who received the alert.
    es.addEventListener('notification.created', () => {
      void qc.invalidateQueries({ queryKey: getListNotificationsQueryKey() });
    });
    es.addEventListener('notification.updated', () => {
      void qc.invalidateQueries({ queryKey: getListNotificationsQueryKey() });
    });

    // ─── ledger.updated ───────────────────────────────────────────────────
    // Fired when a ledger entry is patched (e.g. bill image attached after
    // the initial offline→online retry). Payload: { partyId, entryId }.
    es.addEventListener('ledger.updated', (e: MessageEvent) => {
      try {
        const { partyId } = JSON.parse(e.data as string) as { partyId: string };
        void qc.invalidateQueries({ queryKey: getListLedgerEntriesQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getGetPartyQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
        void qc.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      } catch {
        void qc.invalidateQueries();
      }
    });

    // ─── ledger.deleted ───────────────────────────────────────────────────
    // Fired when a transaction is deleted from any device. Payload: { partyId, entryId }.
    // On the originating device the caches are already updated optimistically;
    // these invalidations reconcile them with the server's authoritative response
    // and propagate the deletion to all other devices simultaneously.
    es.addEventListener('ledger.deleted', (e: MessageEvent) => {
      try {
        const { partyId } = JSON.parse(e.data as string) as { partyId: string };
        void qc.invalidateQueries({ queryKey: getListLedgerEntriesQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getGetPartyQueryKey(partyId) });
        void qc.invalidateQueries({ queryKey: getListPartiesQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
        void qc.invalidateQueries({ queryKey: getListGlobalLedgerEntriesQueryKey() });
      } catch {
        void qc.invalidateQueries();
      }
    });

    // ─── settings.updated ─────────────────────────────────────────────────
    es.addEventListener('settings.updated', () => {
      void qc.invalidateQueries({ queryKey: getGetBusinessSettingsQueryKey() });
      void qc.invalidateQueries({ queryKey: authMeQueryKey() });
    });

    // ── Cleanup ───────────────────────────────────────────────────────────
    return () => {
      disposed = true;
      es.close();
      window.clearInterval(fallbackTimer);
      if (offlineTimer !== null) clearTimeout(offlineTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', refreshForegroundPartyData);
      window.removeEventListener('pageshow', refreshForegroundPartyData);
      window.removeEventListener('online', handleBrowserOnline);
    };
  }, [enabled, onConnectionChange, beforeOnlineRefresh, qc, businessId, userId]);
}
