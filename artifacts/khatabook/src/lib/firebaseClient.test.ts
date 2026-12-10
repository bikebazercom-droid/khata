import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), auth: { currentUser: null } }));
vi.mock('firebase/app', () => ({
  getApps: () => [],
  initializeApp: vi.fn(() => ({})),
}));
vi.mock('firebase/auth', () => ({
  browserLocalPersistence: {},
  getAuth: () => mocks.auth,
  getRedirectResult: vi.fn(),
  GoogleAuthProvider: class { setCustomParameters() {} },
  onAuthStateChanged: vi.fn(),
  setPersistence: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithRedirect: vi.fn(),
  signOut: mocks.signOut,
}));
import {
  isFirebaseConfigured,
  signOutFirebase,
  subscribeFirebaseEmail,
} from './firebaseClient';

describe('Firebase web auth helpers and logout after staff revocation', () => {
  beforeEach(() => {
    for (const name of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID', 'APP_ID']) {
      vi.stubEnv(`VITE_FIREBASE_${name}`, 'test-public-value');
    }
    mocks.signOut.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reports configured state and degrades subscribeFirebaseEmail cleanly when env vars are missing', () => {
    expect(isFirebaseConfigured()).toBe(true);
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    expect(isFirebaseConfigured()).toBe(false);
    const onEmail = vi.fn();
    const unsub = subscribeFirebaseEmail(onEmail);
    expect(onEmail).toHaveBeenCalledWith(null);
    expect(() => unsub()).not.toThrow();
  });

  it('clears the provider even when the revoked app session returns 403', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
    await signOutFirebase();
    expect(mocks.signOut).toHaveBeenCalledWith(mocks.auth);
  });

  it('does not retain the provider when the logout audit fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network unavailable')));
    await expect(signOutFirebase()).rejects.toThrow('Network unavailable');
    expect(mocks.signOut).toHaveBeenCalledWith(mocks.auth);
  });
});
