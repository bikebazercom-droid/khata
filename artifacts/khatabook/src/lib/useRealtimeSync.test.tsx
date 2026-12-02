import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
const streams = vi.hoisted(() => ({ created: [] as Array<{
  url: string; businessId: string | null; close: ReturnType<typeof vi.fn>; reconnect: ReturnType<typeof vi.fn>;
  handlers: Record<string, (event: MessageEvent) => void>;
}> }));
vi.mock('./fetchEventStream', () => ({
  createFetchEventStream: (url: string, businessId: string | null) => {
    const stream = { url, businessId, close: vi.fn(), reconnect: vi.fn(), handlers: {} as Record<string, (event: MessageEvent) => void> };
    streams.created.push(stream);
    return {
      close: stream.close,
      reconnect: stream.reconnect,
      addEventListener: (type: string, handler: (event: MessageEvent) => void) => { stream.handlers[type] = handler; },
    };
  },
}));
import { useRealtimeSync } from './useRealtimeSync';
const online = vi.fn();
function Probe({ book }: { book: string }) {
  useRealtimeSync(true, online, undefined, book, 'staff-user');
  return null;
}
afterEach(() => {
  cleanup(); streams.created.length = 0; online.mockReset();
  vi.useRealTimers(); vi.unstubAllGlobals();
});
describe('live ledger cache sync', () => {
  it('revalidates access and resets open private ledgers when a grant changes', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const reset = vi.spyOn(client, 'resetQueries');
    render(<QueryClientProvider client={client}><Probe book="book-a" /></QueryClientProvider>);
    act(() => streams.created[0]!.handlers['access.changed']!(new MessageEvent('access.changed', { data: '{}' })));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['auth-me'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['owner-workers'] });
    const predicate = reset.mock.calls[0]![0]!.predicate!;
    const matches = (path: string) => predicate(client.getQueryCache().build(client, { queryKey: [path] }));
    expect(matches('/api/parties/customer/ledger-entries')).toBe(true);
    expect(matches('/api/parties/customer')).toBe(true);
    expect(matches('/api/settings')).toBe(false);
  });
  it('refreshes party list and ledger details together and reconnects to the selected book', () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: React.PropsWithChildren) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const view = render(<Probe book="book-a" />, { wrapper });
    const a = streams.created[0]!;
    expect(a.businessId).toBe('book-a');
    act(() => a.handlers['ledger.created']!(new MessageEvent('ledger.created', { data: '{"partyId":"party-1"}' })));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/parties/party-1/ledger-entries'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/parties'] });
    view.rerender(<Probe book="book-b" />);
    expect(a.close).toHaveBeenCalledOnce();
    expect(streams.created[1]!.businessId).toBe('book-b');
  });

  it('keeps normal API access online and refreshes caches when a proxy breaks only streaming', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"ok"}')));
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(<QueryClientProvider client={client}><Probe book="book-a" /></QueryClientProvider>);
    act(() => streams.created[0]!.handlers.error!(new MessageEvent('error')));
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(online).toHaveBeenCalledWith(true);
    expect(online).not.toHaveBeenCalledWith(false);
    expect(invalidate).toHaveBeenCalledWith();
  });

  it('reconciles a silently stalled connected stream without reading other books or auth', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const refresh = vi.spyOn(client, 'refetchQueries');
    render(<QueryClientProvider client={client}><Probe book="book-a" /></QueryClientProvider>);
    act(() => streams.created[0]!.handlers.connected!(new MessageEvent('connected')));
    refresh.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    const call = refresh.mock.calls.find(([filter]) =>
      filter?.type === 'active' && typeof filter.predicate === 'function');
    expect(call).toBeDefined();
    const predicate = call![0]!.predicate!;
    const matches = (path: string, book = 'book-a') => predicate(
      client.getQueryCache().build(client, { queryKey: [path, { activeBusinessId: book }] }),
    );
    for (const path of ['/api/parties', '/api/parties/p1', '/api/parties/p1/ledger-entries', '/api/dashboard/summary', '/api/ledger-entries']) {
      expect(matches(path)).toBe(true);
      expect(matches(path, '__default_business__')).toBe(true);
      expect(matches(path, 'book-b')).toBe(false);
    }
    expect(matches('/api/auth/me')).toBe(false);
    expect(matches('/api/settings')).toBe(false);
    expect(call![1]).toEqual({ cancelRefetch: false });
  });

  it('renews a suspended WebView stream immediately on return to foreground', () => {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><Probe book="book-a" /></QueryClientProvider>);
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(streams.created[0]!.reconnect).toHaveBeenCalledOnce();
  });

  it.each(['ledger.created', 'ledger.updated', 'ledger.deleted'])('refreshes both adjustment ledgers on %s', (type) => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(<QueryClientProvider client={client}><Probe book="book-a" /></QueryClientProvider>);
    act(() => {
      for (const partyId of ['source', 'target']) streams.created[0]!.handlers[type]!(
        new MessageEvent(type, { data: JSON.stringify({ partyId }) }),
      );
    });
    for (const id of ['source', 'target']) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [`/api/parties/${id}/ledger-entries`] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [`/api/parties/${id}`] });
    }
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['/api/parties'] });
  });
});
