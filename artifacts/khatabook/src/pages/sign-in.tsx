import { useCallback, useEffect, useRef, useState } from 'react';
import { sendOtp, verifyOtp, fetchMe, type OtpDeliveryMethod } from '@/lib/phoneAuth';
import { authMeQueryKey } from '@/lib/authQueryKeys';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { PageMeta } from '@/components/layout/page-meta';
import { SiteFooter } from '@/components/layout/site-footer';
import {
  exchangeFirebaseIdToken,
  exchangeGoogleIdTokenForFirebaseIdToken,
} from '@/lib/firebaseClient';
import { exchangeGoogleCredential } from '@/lib/googleSignIn';
import { loadGoogleIdentityServices } from '@/lib/googleIdentityServices';
import {
  NATIVE_GOOGLE_AUTH_ERROR_EVENT,
  NATIVE_GOOGLE_ID_TOKEN_EVENT,
  isInsideNativeWebView,
  postNativeGoogleSignInRequest,
} from '@/lib/nativePushBridge';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

export function SignInPage() {
  return (
    <>
      <PageMeta
        title="Sign In | BanglaKhata - Business Ledger"
        description="Sign in to BanglaKhata with Email, Google, or a phone verification code to access your business ledger."
      />
      <div className="sign-in-page h-[100dvh] overflow-y-auto overscroll-y-contain bg-gradient-to-b from-[#1B3A6B] to-[#2a5298] flex flex-col items-center justify-center px-4 py-12">
        {/* Brand logo */}
        <div className="sign-in-brand mb-8 flex flex-col items-center gap-4">
          <img
            src={`${basePath}/logo-icon.svg`}
            alt="Banglakhata"
            className="w-24 h-24 drop-shadow-xl"
          />
          <div className="text-center">
            <p className="text-white font-extrabold text-3xl tracking-tight leading-tight">Banglakhata</p>
          </div>
        </div>
        <div className="w-full max-w-[440px]">
          <SignInTabs />
        </div>
        <SiteFooter tone="dark" />
      </div>
    </>
  );
}

function SignInTabs() {
  const [tab, setTab] = useState<'google' | 'phone'>('google');

  return (
    <div>
      {/* Tab bar */}
      <div className="sign-in-tab-bar flex rounded-xl bg-white/20 p-1 mb-6">
        <button
          onClick={() => setTab('google')}
          className={`flex-1 text-sm font-medium py-2 rounded-lg transition-colors ${
            tab === 'google'
              ? 'bg-white text-[#1B3A6B] shadow-sm font-bold'
              : 'text-white/80 hover:text-white'
          }`}
        >
          Google
        </button>
        <button
          onClick={() => setTab('phone')}
          className={`flex-1 text-sm font-medium py-2 rounded-lg transition-colors ${
            tab === 'phone'
              ? 'bg-white text-[#1B3A6B] shadow-sm font-bold'
              : 'text-white/80 hover:text-white'
          }`}
        >
          Phone Number
        </button>
      </div>

      {tab === 'google' ? (
        <GoogleSignIn />
      ) : (
        <PhoneSignIn />
      )}
    </div>
  );
}

function GoogleSignIn() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const cancelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeWebView = isInsideNativeWebView();
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
  const webGoogleUnavailable = !nativeWebView && !googleClientId;

  const completeNativeFirebaseSignIn = useCallback(async (firebaseIdToken: string) => {
    await exchangeFirebaseIdToken(firebaseIdToken);
    const me = await fetchMe();
    queryClient.setQueryData(authMeQueryKey(), me);
    setLocation(me.role === 'owner' ? '/dashboard' : '/');
  }, [queryClient, setLocation]);

  const completeGoogleSignIn = useCallback(async (credential: string) => {
    if (cancelTimerRef.current) clearTimeout(cancelTimerRef.current);
    cancelTimerRef.current = null;
    if (!credential) {
      setLoading(false);
      setError('Google did not return a sign-in credential. Please try again.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await exchangeGoogleCredential(credential);
      const me = await fetchMe();
      queryClient.setQueryData(authMeQueryKey(), me);
      setLocation(me.role === 'owner' ? '/dashboard' : '/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [queryClient, setLocation]);

  useEffect(() => {
    if (nativeWebView || !googleClientId || !googleButtonRef.current) return;
    let active = true;
    const buttonHost = googleButtonRef.current;
    void loadGoogleIdentityServices()
      .then(() => {
        if (!active || !buttonHost || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          auto_select: false,
          callback: (response) => {
            if (active) void completeGoogleSignIn(response.credential ?? '');
          },
        });
        window.google.accounts.id.renderButton(buttonHost, {
          theme: 'outline',
          size: 'large',
          type: 'standard',
          text: 'signin_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.round(Math.min(380, buttonHost.clientWidth || 360)),
          click_listener: () => {
            if (!active) return;
            setError('');
            setLoading(true);
            if (cancelTimerRef.current) clearTimeout(cancelTimerRef.current);
            cancelTimerRef.current = setTimeout(() => {
              if (!active) return;
              setLoading(false);
              setError('Google sign-in was cancelled or timed out. You can try again.');
            }, 60_000);
          },
        });
      })
      .catch(() => {
        if (active) setError('Google sign-in could not be loaded. Check your connection and try again.');
      })
    return () => {
      active = false;
      if (cancelTimerRef.current) clearTimeout(cancelTimerRef.current);
      cancelTimerRef.current = null;
      window.google?.accounts.id.cancel();
      buttonHost?.replaceChildren();
    };
  }, [completeGoogleSignIn, googleClientId, nativeWebView]);

  useEffect(() => {
    let active = true;
    const handleNativeGoogleToken = (event: Event) => {
      const idToken = (event as CustomEvent<{ idToken?: unknown }>).detail?.idToken;
      if (typeof idToken !== 'string' || !idToken) return;
      setError('');
      setLoading(true);
      void exchangeGoogleIdTokenForFirebaseIdToken(idToken)
        .then((firebaseIdToken) => completeNativeFirebaseSignIn(firebaseIdToken))
        .catch((err: unknown) => {
          if (active) setError(err instanceof Error ? err.message : 'Google sign-in failed.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    const handleNativeGoogleError = (event: Event) => {
      const message = (event as CustomEvent<{ message?: unknown }>).detail?.message;
      if (typeof message === 'string' && message) setError(message);
      setLoading(false);
    };
    window.addEventListener(NATIVE_GOOGLE_ID_TOKEN_EVENT, handleNativeGoogleToken);
    window.addEventListener(NATIVE_GOOGLE_AUTH_ERROR_EVENT, handleNativeGoogleError);
    return () => {
      active = false;
      window.removeEventListener(NATIVE_GOOGLE_ID_TOKEN_EVENT, handleNativeGoogleToken);
      window.removeEventListener(NATIVE_GOOGLE_AUTH_ERROR_EVENT, handleNativeGoogleError);
    };
  }, [completeNativeFirebaseSignIn]);

  function handleNativeGoogleSignIn() {
    setError('');
    setLoading(true);
    if (!postNativeGoogleSignInRequest()) {
      setLoading(false);
      setError('এই অ্যাপে Google sign-in চালু করা যায়নি।');
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
      <h2 className="text-center text-xl font-semibold text-slate-900">Welcome back</h2>
      <p className="mb-6 mt-1 text-center text-sm text-slate-500">Sign in to your ledger account</p>
      {webGoogleUnavailable && (
        <p role="status" className="mb-4 text-center text-sm text-amber-800">
          Google sign-in is not configured. Phone Number sign-in is still available.
        </p>
      )}
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {nativeWebView ? (
        <button
          type="button"
          onClick={handleNativeGoogleSignIn}
          disabled={loading}
          className="flex w-full items-center justify-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
        >
          <span aria-hidden="true" className="text-base font-bold text-[#4285f4]">G</span>
          {loading ? 'Signing in…' : 'Sign in with Google'}
        </button>
      ) : googleClientId ? (
        <div className={loading ? 'pointer-events-none opacity-60' : ''} aria-busy={loading}>
          <div ref={googleButtonRef} className="flex min-h-11 justify-center" />
          {loading && <p role="status" className="mt-2 text-center text-sm text-slate-500">Signing in with Google…</p>}
        </div>
      ) : (
        <button type="button" disabled className="w-full rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
          Sign in with Google
        </button>
      )}
    </div>
  );
}

export function PhoneSignIn() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<OtpDeliveryMethod>('sms');
  const [step, setStep] = useState<'phone' | 'otp' | 'success'>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function requestOtp(method: OtpDeliveryMethod) {
    setError('');
    setLoading(true);
    try {
      await sendOtp(phone, method);
      setDeliveryMethod(method);
      setStep('otp');
    } catch (err: any) {
      setError(err.message ?? 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    await requestOtp('sms');
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const me = await verifyOtp(phone, code);
      if (me.previewOnly) {
        setStep('success');
        return;
      }
      // Seed React Query's auth-me cache with the fresh response so
      // useAppAuth resolves immediately — no hard reload needed.
      qc.setQueryData(authMeQueryKey(), me);
      setLocation(me.role === 'owner' ? '/dashboard' : '/');
    } catch (err: any) {
      setError(err.message ?? 'Invalid code');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="phone-sign-in-card bg-white rounded-2xl shadow-lg border border-slate-200 p-8">

      {step === 'success' ? (
        <div className="text-center" role="status" data-testid="preview-otp-success">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 text-2xl" aria-hidden="true">
            ✓
          </div>
          <h2 className="text-xl font-semibold text-slate-900 mb-2">
            OTP verified
          </h2>
          <p className="text-sm leading-6 text-slate-600">
            The code was verified successfully. This is an isolated Replit Preview test; it does not create a Hostinger account or load ledger data.
          </p>
          <button
            type="button"
            onClick={() => { setStep('phone'); setPhone(''); setCode(''); setError(''); }}
            className="mt-6 w-full rounded-lg bg-slate-900 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            Test another number
          </button>
        </div>
      ) : step === 'phone' ? (
        <>
          <h2 className="text-xl font-semibold text-slate-900 text-center mb-1">
            Sign in with phone
          </h2>
          <p className="text-sm text-slate-500 text-center mb-6">
            We'll send a 6-digit code to your number
          </p>
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Phone number
              </label>
              <div className="flex">
                <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-slate-200 bg-slate-50 text-slate-500 text-sm">
                  🇧🇩 +88
                </span>
                <input
                  type="tel"
                  placeholder="01XXXXXXXXX"
                  data-testid="input-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="flex-1 rounded-r-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  required
                  autoFocus
                />
              </div>
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button
              type="submit"
              data-testid="button-send-otp"
              disabled={loading}
              className="w-full bg-slate-900 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {loading ? 'Sending…' : 'Send code'}
            </button>
            <button
              type="button"
              data-testid="button-send-otp-whatsapp"
              onClick={() => void requestOtp('whatsapp')}
              disabled={loading}
              className="w-full rounded-lg border border-green-600 bg-white py-2.5 text-sm font-medium text-green-700 hover:bg-green-50 disabled:cursor-wait disabled:opacity-50 transition-colors"
            >
              {loading ? 'Sending…' : 'Send OTP via WhatsApp'}
            </button>
          </form>
        </>
      ) : (
        <>
          <h2 className="text-xl font-semibold text-slate-900 text-center mb-1">
            Enter the code
          </h2>
          <p className="text-sm text-slate-500 text-center mb-6">
            Sent to {phone} via {deliveryMethod === 'whatsapp' ? 'WhatsApp' : 'SMS'}. The code is valid for 15 minutes.
          </p>
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                6-digit code
              </label>
              <input
                type="text"
                inputMode="numeric"
                placeholder="123456"
                data-testid="input-otp-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value
                  .replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6))
                  .replace(/\D/g, '')
                  .slice(0, 6))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 text-center tracking-widest text-lg bg-white focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                required
                autoFocus
              />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button
              type="submit"
              data-testid="button-verify-otp"
              disabled={loading}
              className="w-full bg-slate-900 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {loading ? 'Verifying…' : 'Verify & sign in'}
            </button>
            <button
              type="button"
              data-testid="button-back-to-phone"
              onClick={() => { setStep('phone'); setCode(''); setError(''); }}
              className="w-full text-sm text-slate-500 hover:text-slate-700 py-1"
            >
              ← Back
            </button>
          </form>
        </>
      )}

      <p className="phone-sign-in-footer text-center text-xs text-slate-400 mt-6">
        Don't have an account?{' '}
        <a href={`${basePath}/sign-up`} className="text-sky-600 hover:underline">
          Sign up
        </a>
      </p>
    </div>
  );
}
