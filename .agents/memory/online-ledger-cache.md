---
name: Fast ledger relaunch
description: The app's persisted ledger snapshots are a first-paint cache, not an authority when a live server is reachable.
---

Restore snapshots only for the current actor and business. On online launches, display them immediately but mark them stale so active queries refresh from the server; realtime invalidations remain the cross-device freshness path. Clear the relevant scope on logout, account change, or revoked access.

**Why:** Owners need a usable first screen while the WebView and API start, but financial data must still converge to the server's current state.

**How to apply:** Keep hydration business-scoped, allow a live query response to win any restore race, and do not treat the persisted snapshot as proof that data is current.
