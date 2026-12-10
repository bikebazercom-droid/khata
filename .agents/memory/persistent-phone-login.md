---
name: Persistent phone login
description: User expectation for login lifetime and the WebView secure-storage boundary.
---
Keep users signed in when closing and reopening the app; require sign-in again after explicit logout or authoritative security revocation, not routine app lifecycle events.

**Why:** The user reported repeated OTP sign-in after leaving the app and explicitly requested persistence until logout.

**How to apply:** Phone login inside the embedded website needs an acknowledged transfer to native secure storage, not only a WebView cookie. Retain cookie authentication for browsers and compatibility with older app builds. Never put bearer tokens in browser local storage or offline ledger caches. App-data deletion or OS storage removal cannot preserve login.

Cover switching to another app and returning to create an entry, not only initial login or a cold restart.

**Why:** The user repeated that OTP login succeeds but the session is lost specifically when returning from another app and submitting a new entry. They require persistence until manual logout.

**How to apply:** Verify authenticated write requests after background/resume with missing or stale WebView cookies. A successful startup cookie exchange alone does not satisfy this requirement. State plainly when a fix requires an updated Android binary; a website deployment does not update the installed app.

Do not delete the saved credential solely because a background identity query returned an error.

**Why:** A request made with an old credential can finish after a new OTP session has been accepted; treating that stale result as logout destroys the new login.

**How to apply:** Keep durable credentials through query failures and use explicit logout or an authenticated, current-session rejection to clear them. Backend authorization must continue to reject revoked credentials.
