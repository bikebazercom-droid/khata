# Hostinger environment configuration

This project uses one Node.js API server to serve the BanglaKhata web app and
admin app. Hostinger's environment is separate from Replit's; a secret visible
in Replit does not mean the same variable exists on Hostinger.

## Build and Node application settings

- Node.js: 22 or newer (24 is used in the workspace).
- pnpm: 10.26+ or 11.x. The root package accepts both instead of pinning a
  single patch release, so Hostinger's pnpm 11 runtime is supported.
- Build command: `pnpm run build:hostinger`
- Required build-time variable: `HOSTINGER_EXTERNAL_CLERK_PUBLISHABLE_KEY` or
  `VITE_CLERK_PUBLISHABLE_KEY`. Set either to the publishable key for the
  external Clerk instance used by this deployment. It is public configuration,
  not a secret. Vite embeds it in the frontend during build; changing a runtime
  variable alone does not update an already-built frontend.
- Entry File: `artifacts/api-server/dist/index.mjs`
- Runtime start command, if Hostinger asks for one:
  `node --enable-source-maps artifacts/api-server/dist/index.mjs`
- Do not set the Entry File to `pnpm start`.
- Set the public Firebase Web Auth variables (`VITE_FIREBASE_API_KEY`,
  `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
  `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, and
  `VITE_FIREBASE_APP_ID`) for the build, and set `VITE_FIREBASE_API_KEY` in the
  Node runtime so the API server can verify Firebase ID tokens. Enable Google
  sign-in in Firebase Authentication and add `banglakhata.com` to Firebase
  Console's Authorized Domains. No Supabase Auth configuration is required.
- For Google Identity Services web sign-in, set `VITE_GOOGLE_CLIENT_ID` in the
  frontend build environment and the matching `GOOGLE_CLIENT_ID` in the Node
  runtime. These are public OAuth client IDs, not client secrets. The backend
  verifies the Google ID token and issues an HttpOnly app-session cookie.
  Google OAuth apps in Testing mode still accept only the configured test users;
  code cannot remove that Google Console restriction. Publish the consent screen
  to Production when sign-in should be available to everyone.

## Public phone sign-in and persistent Android sessions

- No admin pre-approval is required. A verified Bangladesh mobile number
  creates a private, empty owner ledger unless it belongs to an existing
  account or a pending staff invitation.
- Keep `SESSION_SECRET` unchanged across restarts, redeployments, and every
  running API instance. Changing it invalidates saved login credentials and
  outstanding OTPs. Rotate it only intentionally for security.
- OTPs remain single-use and valid for 15 minutes. If an older server already
  consumed a code before account creation failed, request one fresh code after
  deploying the fix; old consumed codes cannot be recovered.
- Deploying the website/API from GitHub does not replace an installed Android
  APK. The current mobile source saves phone credentials in SecureStore and
  authenticates WebView API requests independently of cookie loss. Install an
  updated Android build for these native changes, then complete OTP login once.
- Switching apps, backgrounding, or a failed background identity request must
  not erase the saved phone credential. Manual logout, account deletion, and
  server-enforced security revocation still apply.

## Health checks

- `GET /api/healthz` confirms the API process is responding; it does not query MySQL.
- `GET /api/readyz` runs a lightweight database query. It returns HTTP 200 with
  `{"status":"ready"}` when MySQL is reachable, or HTTP 503 with
  `{"status":"not_ready"}` otherwise. Use this route to check database readiness;
  it does not expose connection or database details.

## Required runtime variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Hostinger-provided listening port. The server exits with a clear error if it is absent or invalid. |
| `NODE_ENV=production` | Enables production security behavior. |
| `SERVE_FRONTENDS=true` | Serves the built web and admin apps from the API server. This is the production default unless explicitly set to `false`. |
| `DATABASE_URL` | Hostinger MySQL connection string (`mysql://user:password@host:3306/database`). `MYSQL_DATABASE_URL` is also supported and takes precedence when set. |
| `SESSION_SECRET` | Long, random server secret used for phone sessions, OTP hashing, and persistent rate limits. |
| `GOOGLE_CLIENT_ID` | Google Web OAuth client ID used to verify Google Identity Services ID tokens. |
| `ADMIN_USERNAME` | Admin-panel login name. |
| `ADMIN_PASSWORD` | Strong, unique admin-panel password. |
| `ADMIN_SECRET` | Long, random secret used to sign admin sessions; keep distinct from `SESSION_SECRET`. |

### Replit development preview database

- In `NODE_ENV=development`, the API uses `MYSQL_DATABASE_URL` first, then
  `HOSTINGER_MYSQL_URL`, then `DATABASE_URL`. This lets the Replit preview use
  the configured Hostinger MySQL target when Replit's runtime-managed
  `DATABASE_URL` points to an unavailable local database.
- The `HOSTINGER_MYSQL_URL` fallback is development-only; production continues
  to use `MYSQL_DATABASE_URL` or `DATABASE_URL`.
- The Replit preview will read and write the same live ledger data as Hostinger.
  Set `MYSQL_DATABASE_URL` to a separate staging database to avoid preview
  changes affecting real users.

For Clerk sign-in, also set `CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` at
runtime to keys from the same external Clerk instance as the build-time
`HOSTINGER_EXTERNAL_CLERK_PUBLISHABLE_KEY`. Keep the secret key in Hostinger's
secret-variable settings.

The Node entry point is `artifacts/api-server/dist/index.mjs`; the repository
root `main.py` is an unrelated placeholder and must not be used to start this
application. The Node server listens on Hostinger's `PORT` and serves the web
app, `/api/*`, and `/admin/*` from that same origin. Same-origin browser API
requests do not require CORS; `CORS_ALLOWED_ORIGINS` is for cross-origin
object-storage uploads and should contain only exact web origins when that
feature is configured.

## Database migrations (Hostinger MySQL)

Before deploying code that requires a schema change, run
`pnpm run db:migrate:hostinger-mysql` with `MYSQL_DATABASE_URL` (or `DATABASE_URL`)
set to the intended Hostinger MySQL database and
`HOSTINGER_DATABASE_MIGRATION_CONFIRM=apply`.
The command applies every pending SQL file in `mysql/migrations/` in filename
order, records its version and SHA-256 checksum in `banglakhata_schema_migrations`,
and serializes concurrent runs using a MySQL `GET_LOCK` advisory lock. It refuses
changed migration files whose checksums were already recorded; add a new
migration instead of editing an applied one. The build and API startup do not
apply database migrations, avoiding production DDL on routine builds and restarts.

Name new migration files `YYYYMMDD_NNNNNN_description.sql` and never edit a
migration after it has been recorded as applied.

```sh
HOSTINGER_DATABASE_MIGRATION_CONFIRM=apply pnpm run db:migrate:hostinger-mysql
```

### Migrating data from Supabase PostgreSQL to Hostinger MySQL

Two repeatable modes are supported by `pnpm run db:migrate:supabase-to-mysql`:

1. **phpMyAdmin SQL import (recommended when Remote MySQL is disabled):**
   Generate a self-contained SQL dump (schema + all 24 tables + deferred transfer links):
   `node lib/db/scripts/migrate-supabase-to-mysql.mjs --export-sql generated-artifacts/banglakhata-hostinger-mysql-migration.sql`
   Import the `.sql` or `.sql.zip` file in Hostinger hPanel → **Databases → phpMyAdmin → Import**.
2. **Direct over Remote MySQL:**
   Run `MIGRATE_DATA_CONFIRM=apply pnpm run db:migrate:supabase-to-mysql -- --apply` with `HOSTINGER_DATABASE_URL` (source PostgreSQL) and `HOSTINGER_MYSQL_URL` (target MySQL). The script verifies row counts and summed party/ledger balances automatically. Disable Remote MySQL after migration finishes.

After importing data into Hostinger MySQL:
- Update Hostinger Node.js `DATABASE_URL` to `mysql://USER:PASSWORD@127.0.0.1:3306/DATABASE_NAME` (or your Hostinger MySQL host) and remove `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`.
- Confirm Firebase Authentication has Google Sign-In enabled and `banglakhata.com` listed under Authorized Domains.
- Redeploy/restart the Hostinger Node.js app and verify `GET /api/readyz` returns `{"status":"ready"}`.

Realtime sync across SSE clients delivers immediately in-process and uses the
short-lived `realtime_events` MySQL table for cross-instance fan-out (no
PostgreSQL `LISTEN`/`NOTIFY` dependency). Healthy API instances poll for remote
events every 250 ms and back off during database failures. Cross-instance
updates require `/api/readyz` to return `{"status":"ready"}` and the
`realtime_events` table to exist.

## SMS OTP configuration

- `SMS_NET_BD_API_KEY` is required to deliver phone OTPs. Store it as a
  **backend runtime secret** in Hostinger. Do not put it in a `VITE_*` variable,
  browser code, a URL, or the admin form.
- `SMS_NET_BD_API_URL` is optional. If omitted, the server uses
  `https://api.sms.net.bd/sendsms`. Overrides are accepted only for that exact
  HTTPS host and path, so the API key cannot be sent to an arbitrary endpoint.
- If the API key is missing, the API still starts. Startup logs a warning, the
  admin OTP settings page reports the missing configuration, and send requests
  return a generic 503. Logs identify the failure stage and safe provider/HTTP
  error codes; they do not include OTPs, phone numbers, API keys, or response
  bodies.
- Saving the OTP setting does not send a test SMS. Confirm delivery only with an
  authorized test number and an intentional sign-in request.

## OTP rate limits

The phone OTP routes use a MySQL-backed rate limiter (`otp_rate_limit_counters`,
created by `mysql/migrations/20261210_000001_initial_mysql_schema.sql`) before
validating the request body or contacting sms.net.bd.

## File storage for Hostinger

For bill-photo/file uploads on Hostinger, use the local storage driver and
persistent paths outside the public web root:

```text
OBJECT_STORAGE_DRIVER=local
LOCAL_PRIVATE_OBJECT_DIR=/home/ACCOUNT/private/banglakhata-objects
LOCAL_OBJECT_STORAGE_SECRET=<set a separate long random secret>
PUBLIC_API_URL=https://your-api-domain.example
PUBLIC_HTML_DIR=/home/ACCOUNT/public_html
CORS_ALLOWED_ORIGINS=https://your-web-domain.example,https://your-admin-domain.example
```

Use absolute paths. The private object directory must be writable by the Node
process and must not be inside (or symlinked into) `PUBLIC_HTML_DIR`. The public
web root must already exist. In production, `CORS_ALLOWED_ORIGINS` is required
for local storage and must list only exact browser origins. Set
`LOCAL_PUBLIC_OBJECT_DIR` only if the public-objects route is needed.

The Replit object-storage variables `PRIVATE_OBJECT_DIR`,
`PUBLIC_OBJECT_SEARCH_PATHS`, and `DEFAULT_OBJECT_STORAGE_BUCKET_ID` are not a
replacement for configuring persistent storage on Hostinger.

## Optional operational settings

- Configure exactly one of `TRUSTED_PROXY_CIDRS` (the actual ingress proxy
  CIDRs) or `CLIENT_IP_MODE=direct` for verified client IP handling and IP
  rate limits. Do not trust arbitrary forwarded headers.
- `LOG_LEVEL` defaults to `info`.
- `AI_INTEGRATIONS_OPENAI_API_KEY` and `AI_INTEGRATIONS_OPENAI_BASE_URL` are
  only needed if the optional AI integration is enabled.

Keep all secrets in Hostinger's server-side environment settings. After
changing runtime variables, restart the Node application. After changing the
Clerk publishable key, rebuild the frontend as well.