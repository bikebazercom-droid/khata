---
name: Balance color semantics
description: Product color convention for party balances and ledger transaction directions.
---

Render a party balance of “আপনি পাবেন” (YOU_WILL_GET) in red and “আপনি দেবেন” (YOU_WILL_GIVE) in green. For each transaction, keep “আপনি দিয়েছেন” red and “আপনি পেয়েছেন” green. A positive signed running balance is red, a negative balance is green, and a zero balance is neutral.

**Why:** The user explicitly defined red as money the shop will receive and green as money the shop will pay, and asked ledger entries to match that meaning.

**How to apply:** Keep these two concepts distinct: party balance colors follow whether the shop receives or pays, while transaction amount colors follow whether the shop gave or received money. Apply the same convention to party lists, ledger summaries, entry balance snapshots, receipts, and reports.
