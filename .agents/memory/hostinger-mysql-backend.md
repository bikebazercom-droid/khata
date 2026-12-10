---
name: Hostinger MySQL backend and Drizzle conventions
description: Backend database layer uses mysql2 + drizzle-orm/mysql2 with MySQL realtime polling and GET_LOCK advisory locks
---

The BanglaKhata backend (`lib/db` and `artifacts/api-server`) runs on Hostinger MySQL (`mysql2/promise` + `drizzle-orm/mysql2`), reading `MYSQL_DATABASE_URL || DATABASE_URL`.

- **No `.returning()`**: Generate UUIDs in application code with `randomUUID()` before inserting, then select by `id` if the full row is needed.
- **Duplicate-ignore syntax**: In Drizzle MySQL, `.ignore()` must precede `.values(...)` (`db.insert(table).ignore().values(...)`).
- **Advisory locks & duplicate errors**: Use `withMysqlAdvisoryLock` (`GET_LOCK`/`RELEASE_LOCK`) and `isDuplicateKeyError` (`ER_DUP_ENTRY` / errno 1062) in `artifacts/api-server/src/lib/mysqlHelpers.ts`.
- **Realtime SSE sync**: `eventBus.ts` delivers immediately in-process and polls the short-lived `realtime_events` MySQL table across instances (no PostgreSQL `LISTEN`/`NOTIFY`).
- **Sandbox constraint**: Local `mariadbd` / `mariadb-install-db` cannot start inside this Replit container because seccomp blocks `openat` with fd `-1`; verify MySQL code via unit tests, `pnpm run typecheck`, and `pnpm run build:hostinger`, or against a remote MySQL target when explicitly authorized.

**Why:** Migrated off Supabase PostgreSQL to Hostinger MySQL to remove Supabase database dependency and pooler incompatibilities.
**How to apply:** Write all new `lib/db` schemas, migrations (`mysql/migrations/`), and `artifacts/api-server` queries in MySQL Drizzle syntax.
