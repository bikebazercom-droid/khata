import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { authMeQueryKey } from '@/lib/authQueryKeys';
import { signOutFirebase } from '@/lib/firebaseClient';
import { signOutSupabase } from '@/lib/supabaseAuth';
import { phoneLogout } from '@/lib/phoneAuth';
import { clearOfflineIdentity, markLocalLogoutPending } from '@/lib/offlineSession';
import { clearAllPendingUploads } from '@/lib/pendingUploads';

/** Revocation is a forced logout, not a screen requiring the worker's consent. */
export function StaffAccessRemovedScreen() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const logout = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    let active = true;
    markLocalLogoutPending();
    clearOfflineIdentity();
    clearAllPendingUploads();
    localStorage.removeItem('selected_business_id');
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth-me' });
    // Keep one sign-out operation across StrictMode's effect replay. Finish all
    // providers before resetting /me so a stale provider cannot restore access.
    logout.current ??= Promise.allSettled([
      phoneLogout(),
      signOutFirebase(),
      signOutSupabase(),
    ]);
    void logout.current.then(() => {
      if (!active) return;
      setLocation('/sign-in', { replace: true });
      // Retaining the revoked error would trap AppRouter on this screen.
      void queryClient.resetQueries({ queryKey: authMeQueryKey(), exact: true });
    });
    return () => { active = false; };
  }, [queryClient, setLocation]);

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-slate-50 px-5 py-10">
      <section role="status" className="w-full max-w-md rounded-2xl bg-white p-7 text-center shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">অ্যাক্সেস সরিয়ে দেওয়া হয়েছে</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          আপনাকে লগআউট করা হচ্ছে। আবার OTP দিয়ে লগইন করে নতুন কোম্পানির নাম দিয়ে নিজের খাতা শুরু করতে পারবেন।
        </p>
      </section>
    </main>
  );
}
