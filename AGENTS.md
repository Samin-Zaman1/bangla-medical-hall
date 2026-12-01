<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Local Supabase stack: ask first

The local Supabase stack (Docker containers `supabase_*_bangla-medical-hall`) is shared with the developer. Do not change its state without asking first. Ask before running any of these:

- `supabase stop` / `npm run db:local:stop`. It deletes the containers. The data volume survives, but the stack disappears from Docker Desktop.
- `supabase db reset` / `npm run db:local:reset`, the E2E suite (`tests/e2e`), or `resetAndSeed`. These `TRUNCATE` every table in the local database.
- `supabase stop --no-backup`, `docker volume rm`, or `docker system prune --volumes`. These permanently delete the local data.

If a task needs a clean database, say so and wait for a go-ahead. If you started the stack yourself, leave it running when you finish unless told otherwise.
