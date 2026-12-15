# Launcher artwork

`icon.png` uses the exact cream open-ledger artwork most recently supplied by
the app owner for the Banglakhata launcher icon, splash screen, and web/PWA
branding.

`adaptive-icon.png` contains the same artwork centered on a transparent square
at 60% of the canvas width. Its near-black outside corners are transparent so
the cream adaptive background configured in `app.json` shows through. Keep this
padding: Android masks adaptive icons into different shapes.

Both files are 1024 × 1024 PNGs. Do not point the adaptive foreground at the
full-size launcher icon.

Android launcher resources are generated locally and are not tracked in this
repository. Any build using an existing native Android directory must refresh
its launcher resources from these assets; changing Expo configuration alone
does not rewrite an already-generated native project. A newly built and
installed app update is required for existing users to receive the new icon.
