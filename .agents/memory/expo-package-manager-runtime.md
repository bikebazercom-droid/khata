---
name: Expo package-manager runtime
description: Managed workflow pnpm self-installation behavior and strict dependency resolution.
---

Match a newly introduced package-manager pin to the managed workflow's installed
pnpm runtime unless changing that runtime is part of the request.

**Why:** Pinning a different pnpm version worked through Corepack in interactive
commands but caused the managed workflow's Nix-provided pnpm to recursively try
to install the requested pnpm version and fail with EAGAIN. Shell-only checks
therefore did not establish workflow compatibility.

**How to apply:** Inspect the workflow's actual executable/version, keep an exact
compatible pin, and verify the managed workflow after pinning. Do not disable the
required Expo login step or rewrite the workflow to hide package-manager errors.

For a plugin that imports undeclared Babel dependencies, repair the dependency
edge rather than relying on incidental workspace hoisting.

**Why:** The Worklets compiler failed to resolve Babel traversal under strict
pnpm even though other workspace packages already installed it.

**How to apply:** Use a narrowly versioned package extension when preserving the
installed SDK, then verify a frozen install, real compiler transform and platform
JavaScript exports. These do not validate a signed Android binary or a phone.
