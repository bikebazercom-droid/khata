import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  beginGoogleSignIn: vi.fn(),
  finishGoogleRedirect: vi.fn(),
  exchangeFirebaseIdToken: vi.fn(),
  exchangeGoogleIdTokenForFirebaseIdToken: vi.fn(),
  isFirebaseConfigured: vi.fn(),
  fetchMe: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('wouter', () => ({
  useLocation: () => ['/sign-in', mocks.navigate],
}));
vi.mock('../lib/firebaseClient', () => ({
  beginGoogleSignIn: mocks.beginGoogleSignIn,
  finishGoogleRedirect: mocks.finishGoogleRedirect,
  exchangeFirebaseIdToken: mocks.exchangeFirebaseIdToken,
  exchangeGoogleIdTokenForFirebaseIdToken: mocks.exchangeGoogleIdTokenForFirebaseIdToken,
  isFirebaseConfigured: mocks.isFirebaseConfigured,
}));
vi.mock('../lib/phoneAuth', () => ({
  sendOtp: vi.fn(),
  verifyOtp: vi.fn(),
  fetchMe: mocks.fetchMe,
}));

import { SignInPage } from '../pages/sign-in';

function showSignIn() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignInPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isFirebaseConfigured.mockReturnValue(true);
  mocks.beginGoogleSignIn.mockResolvedValue({
    user: { getIdToken: vi.fn().mockResolvedValue('firebase-web-id-token') },
  });
  mocks.finishGoogleRedirect.mockResolvedValue(null);
  mocks.exchangeFirebaseIdToken.mockResolvedValue(undefined);
  mocks.fetchMe.mockResolvedValue({
    userId: 'user-1',
    businessId: 'biz-1',
    role: 'owner',
    authMethod: 'firebase',
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Firebase web Google sign-in and availability', () => {
  it('explains unavailable web Google login when Firebase config is missing while keeping phone login usable', () => {
    mocks.isFirebaseConfigured.mockReturnValue(false);
    showSignIn();
    expect(screen.getByRole('status')).toHaveTextContent('Phone Number');
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Phone Number' }));
    expect(screen.getByTestId('input-phone')).toBeInTheDocument();
    expect(screen.getByTestId('button-send-otp')).toBeEnabled();
    expect(mocks.beginGoogleSignIn).not.toHaveBeenCalled();
    expect(mocks.finishGoogleRedirect).not.toHaveBeenCalled();
  });

  it('does not disable native Android Google sign-in when web Firebase configuration is missing', () => {
    mocks.isFirebaseConfigured.mockReturnValue(false);
    const postMessage = vi.fn();
    vi.stubGlobal('ReactNativeWebView', { postMessage });
    showSignIn();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: 'banglakhata-native-google-sign-in' }));
    expect(mocks.beginGoogleSignIn).not.toHaveBeenCalled();
    expect(mocks.finishGoogleRedirect).not.toHaveBeenCalled();
  });

  it('signs in on web via Firebase popup, exchanges the ID token, and navigates to the dashboard', async () => {
    showSignIn();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    await waitFor(() => expect(mocks.beginGoogleSignIn).toHaveBeenCalledOnce());
    await waitFor(() => expect(mocks.exchangeFirebaseIdToken).toHaveBeenCalledWith('firebase-web-id-token'));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('completes a returning Firebase redirect sign-in on mount', async () => {
    mocks.finishGoogleRedirect.mockResolvedValue({
      user: { getIdToken: vi.fn().mockResolvedValue('firebase-redirect-id-token') },
    });
    showSignIn();
    await waitFor(() => expect(mocks.exchangeFirebaseIdToken).toHaveBeenCalledWith('firebase-redirect-id-token'));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/dashboard'));
  });
});
