---
name: Web and Android sign-in providers
description: Both web and Android Google sign-in use Firebase Auth alongside phone OTP
---

Both web (`banglakhata.com`) and Android Google sign-in use Firebase Auth, exchanging verified Firebase ID tokens at `POST /api/auth/firebase/session`. Phone OTP remains independent.

- **Web Google sign-in**: Uses `beginGoogleSignIn` (popup with redirect fallback) and `finishGoogleRedirect` in `artifacts/khatabook/src/lib/firebaseClient.ts`. No Supabase Auth env vars or client bootstrap are required.
- **Returning web Google users**: `getOrCreateFirebaseUser` in `artifacts/api-server/src/middlewares/requireAuth.ts` links existing accounts by verified email (`lower(verified_email)`) and attaches `firebase_uid`, preserving ledgers and staff permissions.
- **Android Google sign-in**: Native Google Sign-In exchanges its Google ID token for a Firebase ID token and posts to the same `/api/auth/firebase/session` endpoint.

**Why:** Migrated web Google sign-in off Supabase Auth onto Firebase Auth so BanglaKhata has zero runtime dependency on Supabase.
**How to apply:** Keep all web and mobile Google sign-in and logout flows on Firebase Auth; do not reintroduce Supabase Auth bootstrap or `VITE_SUPABASE_ANON_KEY` requirements.
