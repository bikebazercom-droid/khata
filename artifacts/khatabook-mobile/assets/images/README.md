# Launcher artwork

`icon.png` uses the exact square artwork supplied by the app owner for the
Banglakhata launcher icon, splash screen, and web/PWA branding.

`adaptive-icon.png` contains the exact same artwork centered on a transparent
square at 60% of the canvas width. Keep this padding: Android masks adaptive
icons into different shapes, and the title at the bottom must stay inside the
central safe area. Its sampled blue background is configured in `app.json`.

Both files are 1024 × 1024 PNGs. Do not point the adaptive foreground at the
unpadded full-bleed icon.

Android launcher resources are generated locally and are not tracked in this
repository. Any build using an existing native Android directory must refresh
its launcher resources from these assets; changing Expo configuration alone
does not rewrite an already-generated native project. A newly built and
installed app update is required for existing users to receive the new icon.
