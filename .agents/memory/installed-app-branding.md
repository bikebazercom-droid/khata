---
name: Installed app branding
description: User requirement for matching Google Play and installed launcher artwork.
---

The user wants the installed app icon to match the Google Play listing's blue
ledger artwork, including the Banglakhata title, rather than the older
cream-colored open-book illustration.

**Why:** The different installed icon confused users after downloading from
the Play Store.

**How to apply:** Reuse the real listing artwork rather than generating an
approximation. Preserve adaptive-icon padding for Android launcher masks.
Explain that changing the website cannot update the installed launcher icon;
a newly built app update is necessary. Do not claim an installed-device match
from source configuration or a browser preview alone.

The app is already published on Google Play's production track. Treat launcher
artwork changes as updates to the existing app, not as a first-time launch.

**Why:** The user confirmed publication and supplied a Play Console dashboard
showing an existing production release at 100% rollout.

**How to apply:** Preserve the existing application identity and signing
continuity. Check the highest used Play Console version code before choosing
a new release number; do not infer production access is missing from a
device listing that happens to display “Beta”.
