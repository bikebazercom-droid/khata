import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  beginGoogleSignIn: vi.fn(),
  finishGoogleRedirect: vi.fn(),
  exchangeFirebaseIdToken: vi.fn(),
  exchangeGoogleIdTokenForFirebaseIdToken: vi.fn(),
  exchangeGoogleCredential: vi.fn(),
  loadGoogleIdentityServices: vi.fn(),
  isFirebaseConfigured: vi.fn(),
  fetchMe: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('wouter', () => ({
  useLocation: () => ['/sign-in', mocks.navigate],
}));
vi.mock('../lib/firebaseClient', () => ({
  exchangeFirebaseIdToken: mocks.exchangeFirebaseIdToken,
  exchangeGoogleIdTokenForFirebaseIdToken: mocks.exchangeGoogleIdTokenForFirebaseIdToken,
  isFirebaseConfigured: mocks.isFirebaseConfigured,
}));
vi.mock('../lib/googleSignIn', () => ({
  exchangeGoogleCredential: mocks.exchangeGoogleCredential,
}));
vi.mock('../lib/googleIdentityServices', () => ({
  loadGoogleIdentityServices: mocks.loadGoogleIdentityServices,
}));
vi.mock('../lib/phoneAuth', () => ({
  sendOtp: vi.fn(),
  verifyOtp: vi.fn(),
  fetchMe: mocks.fetchMe,
}));

import { SignInPage } from '../pages/sign-in';

let googleCredentialCallback: ((response: { credential?: string }) => void) | null = null;

function showSignIn() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignInPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'google-web-client-id');
  mocks.isFirebaseConfigured.mockReturnValue(true);
  mocks.loadGoogleIdentityServices.mockResolvedValue(undefined);
  mocks.exchangeGoogleCredential.mockResolvedValue({
    success: true,
    user: {
      userId: 'user-1', email: 'owner@example.test', displayName: 'Owner',
      role: 'owner', businessId: 'biz-1', businessName: 'আমার খাতা',
    },
  });
  mocks.exchangeFirebaseIdToken.mockResolvedValue(undefined);
  mocks.fetchMe.mockResolvedValue({
    userId: 'user-1',
    businessId: 'biz-1',
    role: 'owner',
    authMethod: 'firebase',
  });
  googleCredentialCallback = null;
  Object.defineProperty(window, 'google', {
    configurable: true,
    value: {
      accounts: {
        id: {
          initialize: vi.fn((options: { callback: (response: { credential?: string }) => void }) => {
            googleCredentialCallback = options.callback;
          }),
          renderButton: vi.fn((host: HTMLElement, options: { click_listener?: () => void }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Sign in with Google';
            button.addEventListener('click', () => options.click_listener?.());
            host.appendChild(button);
          }),
          cancel: vi.fn(),
        },
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Google Identity Services sign-in and availability', () => {
  it('explains unavailable web Google login when the client ID is missing while keeping phone login usable', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    showSignIn();
    expect(screen.getByRole('status')).toHaveTextContent('Phone Number');
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Phone Number' }));
    expect(screen.getByTestId('input-phone')).toBeInTheDocument();
    expect(screen.getByTestId('button-send-otp')).toBeEnabled();
    expect(mocks.loadGoogleIdentityServices).not.toHaveBeenCalled();
  });

  it('does not disable native Android Google sign-in when the web client ID is missing', () => {
    mocks.isFirebaseConfigured.mockReturnValue(false);
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    const postMessage = vi.fn();
    vi.stubGlobal('ReactNativeWebView', { postMessage });
    showSignIn();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: 'banglakhata-native-google-sign-in' }));
    expect(mocks.loadGoogleIdentityServices).not.toHaveBeenCalled();
  });

  it('sends the Google credential to the API and navigates after the cookie session is confirmed', async () => {
    showSignIn();
    await waitFor(() => expect(mocks.loadGoogleIdentityServices).toHaveBeenCalledOnce());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Google' }));
    await waitFor(() => expect(googleCredentialCallback).toBeTypeOf('function'));
    googleCredentialCallback?.({ credential: 'google-id-token' });
    await waitFor(() => expect(mocks.exchangeGoogleCredential).toHaveBeenCalledWith('google-id-token'));
    await waitFor(() => expect(mocks.fetchMe).toHaveBeenCalled());
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/dashboard'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows a useful error when the backend rejects Google sign-in', async () => {
    mocks.exchangeGoogleCredential.mockRejectedValue(new Error('Google account is not allowed.'));
    showSignIn();
    await waitFor(() => expect(mocks.loadGoogleIdentityServices).toHaveBeenCalledOnce());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Google' }));
    await waitFor(() => expect(googleCredentialCallback).toBeTypeOf('function'));
    googleCredentialCallback?.({ credential: 'google-id-token' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Google account is not allowed.');
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('shows a retryable message when Google does not return a credential', async () => {
    showSignIn();
    await waitFor(() => expect(mocks.loadGoogleIdentityServices).toHaveBeenCalledOnce());
    googleCredentialCallback?.({});
    expect(await screen.findByRole('alert')).toHaveTextContent('Google did not return a sign-in credential.');
    expect(mocks.exchangeGoogleCredential).not.toHaveBeenCalled();
  });

  it('shows an error if the Google Identity Services script cannot load', async () => {
    mocks.loadGoogleIdentityServices.mockRejectedValue(new Error('script load failed'));
    showSignIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in could not be loaded.');
  });
});
