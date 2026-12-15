---
name: Installed app branding
description: User requirement for matching Google Play and installed launcher artwork.
---

The user's latest app-branding choice is the supplied cream-colored open-ledger
icon with a gold rising arrow, replacing the previous blue ledger artwork.

**Why:** The user explicitly asked to restore this older design across the
website and app surfaces.

**How to apply:** Reuse the exact supplied image, preserve adaptive-icon
padding for Android launcher masks, and update web, PWA, native launcher, and
splash assets together. A new native app build/update is required to change
installed launcher icons; do not claim an installed-device match from source
configuration or a browser preview alone.

The app is already published on Google Play's production track. Treat launcher
artwork changes as updates to the existing app, not as a first-time launch.

**Why:** The user confirmed publication and supplied a Play Console dashboard
showing an existing production release at 100% rollout.

**How to apply:** Preserve the existing application identity and signing
continuity. Check the highest used Play Console version code before choosing
a new release number; do not infer production access is missing from a
device listing that happens to display “Beta”.
