---
name: Worker invitation identity
description: Why invitations for a verified worker identity are globally exclusive while pending
---

Allow only one pending worker invitation per normalized verified identity across all businesses, even though workers receive access only to assigned parties in one business.

**Why:** Claiming a pending invitation at first sign-in has no unambiguous business selector. Two concurrent pending invitations for the same email could otherwise attach a worker to an arbitrary owner's ledger.

**How to apply:** If multiple-business staff membership is later requested, design an explicit invitation acceptance step and business selection before relaxing this constraint; a business-scoped duplicate check alone is insufficient.

Deleting staff access means removing business access, not destroying the authentication identity or historic transaction attribution. After removal, the user wants the same phone number or Gmail to be usable for a new, separate personal book.

**Why:** The user clarified that deletion must automatically log the friend out, without a confirmation button. They must then verify OTP again and start their own new company/book with a new name. Removal is not a permanent ban; the former employer's ledger and historical creator attribution must remain intact.

**How to apply:** Revoke old sessions, assignments, shared-book memberships and cached staff data; automatically sign out and open sign-in. Only a new verified sign-in may recover a private book; ordinary authenticated requests must never provision one or restore the former grant. Keep the recovered book name blank until company-name onboarding is completed. Keep temporary suspension distinct from permanent access removal. Preserve historical attribution even after the identity changes from staff to personal owner.

Revocation must also cover identity-provider sessions the API has never seen.

**Why:** Tracking only previously observed session IDs leaves an older, unused session able to claim a later reinvitation. Reissued token timestamps do not prove the underlying session is new.

**How to apply:** For identities whose access was deleted, compare the provider's actual session creation time against the revocation cutoff before accepting a reinvitation; fail closed if it cannot be verified.

Adjustment permission and ledger visibility are separate business permissions.

**Why:** The owner explicitly wants staff to adjust from an assigned ledger with selected counterparties without seeing those counterparties' balances or transaction history. Requiring ledger visibility for each destination defeats this privacy requirement.

**How to apply:** Keep owner-selected adjustment destinations independent of ledger assignments. Expose only the destination identity needed for the picker, not its financial details. An explicit ledger grant still confers its usual visibility; an adjustment-only grant must not confer it.