---
name: Hostinger runtime log metadata
description: Preserve safe diagnostic details in Hostinger logs that may omit structured logger fields.
---

When a failure must be diagnosed from Hostinger's exported runtime logs, include controlled stage names and sanitized error codes in the log message itself, not only in structured logger properties. Never include phone numbers, OTPs, tokens, secrets, or raw database error messages.

**Why:** The supplied Hostinger runtime log showed event messages but omitted the structured stage and error-code fields, which hid the cause of OTP verification failures.

**How to apply:** For production errors that the owner may need to share from hPanel, put only allowlisted, non-sensitive diagnostic labels in the human-readable message and keep full details out of the public response.
