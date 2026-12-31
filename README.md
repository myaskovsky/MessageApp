# Channel messages

Angular 22, Node.js / Express 5, TypeScript 6 and PostgreSQL. SQL is written directly with `pg`; no ORM. The supplied schema and `seed.sql` are unchanged.

## Requirements

- Node.js 22.23.1 (`nvm use`), npm 10.9.8.
- Docker with Compose v2 for the supplied PostgreSQL 17 setup, or a separate local PostgreSQL database.
- A modern browser.

## Run locally

Run these commands from the repository root:

```sh
npm ci
npm run setup
npm run db:up
npm run db:seed
npm run dev
```

Start Docker Desktop before `db:up` on macOS. `setup` generates a local password in `server/.env`, does not print it and never overwrites an existing file. Keep that file when restarting the database: the named Docker volume retains its original password. `.env.example` documents the variables without real credentials.

- Application: http://127.0.0.1:4200
- API: http://127.0.0.1:3000/api/channels?userId=1
- Swagger UI: http://127.0.0.1:3000/api/docs/
- OpenAPI: http://127.0.0.1:3000/api/openapi.json

The Angular dev server proxies `/api` to port 3000. If you change the backend port, also update `client/proxy.conf.json`. PostgreSQL is exposed only on `127.0.0.1:5433`. `npm run db:stop` stops it without removing data.

**`db:seed` deletes every row in `channels`, `messages` and `message_reads`. Only use a dedicated test database.** Seed timestamps are relative to the time it is loaded; reloading refreshes expiration dates. Nothing seeds the database automatically on application startup.

### Existing PostgreSQL installation

Create a separate, empty database. Configure `server/.env` using `server/.env.example`: set `DATABASE_URL`, `PGPASSWORD` if password authentication is used, and `PORT`. Load the seed with `psql -v ON_ERROR_STOP=1 -d your_test_database -f seed.sql`, using your normal secure connection environment. Then run `npm run dev`; Docker commands are not needed.

### Production build

```sh
npm run build
npm start
```

The Node.js server serves the built Angular application and API at http://127.0.0.1:3000. PostgreSQL must already be running and seeded. Swagger and its JSON specification are also included in the server build. This is a local test-task setup, not a public deployment configuration.

## Behavior

- User ID is fixed at `1` in `client/src/app/channels-api.service.ts`; API requests also support other positive PostgreSQL integer IDs.
- Channels are shared by all users. Opening a channel does not mark messages as read.
- Both channel summaries and the selected channel's messages refresh every five seconds. Requests time out after ten seconds, never overlap within a polling stream, and resume after errors.
- Switching channels cancels the previous message request. Background failures preserve cached data and show a warning.
- Previously visited channels display their own cached messages immediately while refreshing in the background. Expired messages are filtered before restoring the cache. The first-load message indicator appears only after 150 ms to avoid flashing on fast responses.
- Expiration uses a separate local timer, even when the API fails. Server time is estimated from measured round-trip duration; a newer low-latency response can correct the estimate in either direction. Older requests and slower samples are ignored while a better sample is less than 30 seconds old. Subsequent elapsed time uses a monotonic clock. Expired entries are pruned from message caches. Long timer delays are capped and rescheduled.
- Text is rendered literally, including HTML tags. Broken images have a fallback. The supplied Design channel contains one deliberately invalid image.
- Unread counts update through polling. An expired preview is replaced with the latest remaining active message from the channel cache. If the channel has never been loaded and no replacement is known, the list says “Preview unavailable” rather than incorrectly declaring the channel empty. The next channel response refreshes the summary.

## API

`GET /api/channels?userId=1` returns `{ serverNow, channels }`. Each channel has `id`, `name`, `latestMessage` (a full message or `null`) and numeric `unreadCount`.

`GET /api/channels/:channelId/messages` returns `{ serverNow, messages }`, ordered by `createdAt ASC, id ASC`. Each message has `id`, `channelId`, `type`, `content`, `createdAt` and `expiresAt`.

Active means `expires_at > CURRENT_TIMESTAMP`. The latest active message uses `created_at DESC, id DESC`. The same query timestamp supplies `serverNow`. Existing empty channels return `200` with an empty array; missing channels return `404`. Invalid parameters return `400`, unexpected failures return `500`. Errors use `{ error: { code, message } }`. Dynamic API responses are not cached.

See Swagger for parameter constraints, response schemas and examples. The OpenAPI 3.1 specification explicitly describes `latestMessage` as a message or `null`; contract tests validate real API responses against these schemas.

## Verification

```sh
npm run check
```

This runs strict application and test typechecking, ESLint, Prettier validation, Vitest tests and both production builds. `npm run format` applies formatting.

SQL/API tests load the unchanged seed into a fresh in-memory PGlite instance: actual PostgreSQL compiled to WebAssembly, not a mocked SQL parser. Tests never connect to your configured database. They cover unread counts, ordering, empty/missing channels, direct inserts, validation and errors. Client tests cover offline expiration, polling recovery/timeouts, channel cancellation, large deadlines and cleanup. PGlite tests do not verify the production `pg` network connection or Docker itself.

For a manual smoke test, reload the seed and check user 1 before the first one-minute message expires:

| Channel       | Active messages | Unread | Latest message ID |
| ------------- | --------------- | ------ | ----------------- |
| General       | 4               | 3      | 4                 |
| Announcements | 4               | 3      | 9                 |
| Design        | 3               | 2      | 10                |
| Support       | 0               | 0      | —                 |
| Random        | 0               | 0      | —                 |

Insert a short-lived message into Random:

```sh
docker compose --env-file server/.env exec db psql -U app -d channel_messages -c "INSERT INTO messages (channel_id, type, content, expires_at) VALUES (5, 'text', 'Polling works', now() + interval '20 seconds');"
```

It should appear within one successful polling cycle. After it appears, stop the backend only (`Ctrl+C` in a separately started `npm run dev -w server` session); it should still disappear at expiration. Restart the backend and updates should recover. When testing this way, start the frontend separately with `npm start -w client`.

Also verify the empty states in Support/Random, the broken image fallback and literal HTML in Design, rapid channel changes, and Swagger's “Try it out” requests.

## Suggested indexes

No indexes are applied automatically because the supplied schema must remain unchanged. On a larger dataset, consider:

```sql
CREATE INDEX messages_channel_created_idx
  ON messages (channel_id, created_at DESC, id DESC);

CREATE INDEX messages_channel_expires_idx
  ON messages (channel_id, expires_at);
```

The first supports latest-message lookup and chronological reads; the second can help channel-specific active filtering. These are candidates, not an instruction to add both unconditionally. The current channel query shares an active-message CTE; PostgreSQL can materialize it, so the outer lateral lookups may not benefit directly from base-table indexes. Measure the full query with `EXPLAIN (ANALYZE, BUFFERS)` on realistic data and compare a non-materialized/direct-table formulation before selecting indexes.

The existing `message_reads (message_id, user_id)` primary key already supports read-existence checks. A partial index predicate containing `now()` is not valid because index predicates must be immutable. Expired rows are filtered, not deleted; retention is outside this task.
