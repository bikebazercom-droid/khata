import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authMeQueryKey } from '@/lib/authQueryKeys';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  phone: vi.fn(),
  firebase: vi.fn(),
  supabase: vi.fn(),
  clearIdentity: vi.fn(),
  markLogout: vi.fn(),
  clearUploads: vi.fn(),
}));
vi.mock('wouter', () => ({ useLocation: () => ['/party/old-book', mocks.navigate] }));
vi.mock('@/lib/phoneAuth', () => ({ phoneLogout: mocks.phone }));
vi.mock('@/lib/firebaseClient', () => ({ signOutFirebase: mocks.firebase }));
vi.mock('@/lib/supabaseAuth', () => ({ signOutSupabase: mocks.supabase }));
vi.mock('@/lib/offlineSession', () => ({
  clearOfflineIdentity: mocks.clearIdentity,
  markLocalLogoutPending: mocks.markLogout,
}));
vi.mock('@/lib/pendingUploads', () => ({ clearAllPendingUploads: mocks.clearUploads }));
import { StaffAccessRemovedScreen } from './staff-access-removed-screen';

function renderRevocation() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(authMeQueryKey(), { role: 'staff' });
  client.setQueryData(['/api/parties'], [{ name: 'Old employer customer' }]);
  const reset = vi.spyOn(client, 'resetQueries');
  render(
    <StrictMode>
      <QueryClientProvider client={client}><StaffAccessRemovedScreen /></QueryClientProvider>
    </StrictMode>,
  );
  return { client, reset };
}

describe('forced logout after staff access deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem('selected_business_id', 'former-book');
    mocks.phone.mockResolvedValue(undefined);
    mocks.firebase.mockResolvedValue(undefined);
    mocks.supabase.mockResolvedValue(undefined);
  });

  it('logs out automatically without a click and replaces the old ledger route', async () => {
    const { client, reset } = renderRevocation();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/sign-in', { replace: true }));
    expect(mocks.phone).toHaveBeenCalledTimes(1);
    expect(mocks.firebase).toHaveBeenCalledTimes(1);
    expect(mocks.supabase).toHaveBeenCalledTimes(1);
    expect(mocks.markLogout).toHaveBeenCalled();
    expect(mocks.clearIdentity).toHaveBeenCalled();
    expect(mocks.clearUploads).toHaveBeenCalled();
    expect(localStorage.getItem('selected_business_id')).toBeNull();
    expect(client.getQueryData(['/api/parties'])).toBeUndefined();
    expect(reset).toHaveBeenCalledWith({ queryKey: authMeQueryKey(), exact: true });
  });

  it('waits for provider logout before permitting a fresh sign-in', async () => {
    let finish!: () => void;
    mocks.supabase.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    renderRevocation();
    expect(mocks.navigate).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce());
  });

  it('does not leave the worker stuck if an already-revoked session rejects logout', async () => {
    mocks.phone.mockRejectedValue(new Error('Session already revoked'));
    renderRevocation();
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/sign-in', { replace: true }));
    expect(mocks.supabase).toHaveBeenCalledOnce();
    expect(mocks.firebase).toHaveBeenCalledOnce();
  });
});
