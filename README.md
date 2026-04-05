# Society apartment meter reading platform

Offline-first field capture (QR + camera-only photo + typed reading), Postgres-backed API with **one final reading per meter per window**, duplicate-image detection, signed **capture tickets** via manifest prefetch, Excel/PDF exports, and super-admin crash + break-glass audit hooks.

## Repository layout

| Path | Purpose |
|------|--------|
| [backend/](backend/) | Hono API, Drizzle + Postgres schema, migrations, local image storage |
| [mobile/](mobile/) | Expo app: login, manifest prefetch, QR scan, camera capture, SQLite outbox, sync |
| [docs/](docs/) | Domain rules, API 409 payloads, tickets, outbox, exports, super-admin |

## Backend quick start

1. Start Postgres 16 and create database `meters` (or use Docker: `docker compose up -d` from repo root).
2. `cd backend && cp .env.example .env` and set `JWT_SECRET` (16+ chars) and `DATABASE_URL`.
3. `npm install && npm run db:migrate && npm run seed && npm run seed:demo`
4. `npm run dev` — API on `http://localhost:8787`.

Demo users from `seed:demo`:

- Super admin: `admin@example.com` / `change-me-please-1` (from `seed`; override with `SEED_SUPER_EMAIL` / `SEED_SUPER_PASSWORD`).
- Society admin: `manager@demo.local` / `DemoPass123!`
- Field worker: `worker@demo.local` / `DemoPass123!`

The demo seed prints `reading_window_id` and meter **QR `public_id` UUIDs** to encode in QR codes.

## Mobile quick start

```bash
cd mobile && npm install && npx expo start
```

Set **API base** in the app. Use your machine’s LAN IP for a physical device. Android emulator: `http://10.0.2.2:8787`.

Flow: sign in as worker → paste **reading window UUID** → **Prefetch manifest** → **Scan QR & capture** → enter reading → **Sync outbox** when online.

## API documentation

See [docs/API.md](docs/API.md) for multipart upload and `409` conflict shapes.

## Production notes

- Point `UPLOAD_DIR` or replace [backend/src/storage/local.ts](backend/src/storage/local.ts) with S3-compatible storage.
- Add Sentry (or similar) and structured logging per [docs/SUPER_ADMIN.md](docs/SUPER_ADMIN.md).
- Enforce HTTPS and rotate `JWT_SECRET` with a proper key-management process.
