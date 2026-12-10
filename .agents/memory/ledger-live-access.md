---
name: Assigned ledger names and live updates
description: User expectations for the shared-book header and immediate entry visibility across sessions.
---

Show the actual name chosen by the person granting access to a ledger, including in the staff header. A persistent loading label is not an acceptable replacement for the known assigned-book name.

**Why:** The user supplied staff screenshots with “লোড হচ্ছে…” above an otherwise loaded ledger and specifically requested the name of the shared khata there.

**How to apply:** Treat the verified assigned business name as usable identity metadata, without granting staff owner-only settings or business-list permissions.

Entries must update both the party list/balances and the detailed ledger, including other authorized sessions viewing the same book. This includes staff-created adjustments and their paired ledger changes, not only ordinary owner-created entries.

**Why:** The user reported long delays after adding entries and requested realtime visibility in both places.

**How to apply:** Check both the originating session and another authorized session, preserve assignment/business isolation, and distinguish streaming failure from loss of normal API connectivity. Verify visible balances and rows without manual refresh, not just the presence of a live connection. Adjustment-only permission must not become permission to read the other party's whole ledger. Do not promise literal zero latency on a network.
