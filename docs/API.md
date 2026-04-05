# API: idempotent reading upload and 409 conflicts

Base URL: `http://localhost:8787` (dev).

## Auth

`POST /v1/auth/login` → `{ token, user }`. Send `Authorization: Bearer <token>` on protected routes.

## Worker: prefetch manifest

`GET /v1/worker/manifest?reading_window_id=<uuid>`

Response: `{ reading_window_id, meters: [{ meter_id, meter_public_id, label, meter_type, zone_id, unit, capture_ticket, capture_ticket_expires_in_sec }] }`

## Worker: submit reading (multipart)

`POST /v1/worker/readings`

Headers:

- `Authorization: Bearer <access_token>`
- `X-Capture-Ticket: <jwt from manifest>`

Form fields:

| Field | Type | Description |
|--------|------|-------------|
| `reading_window_id` | uuid | Must match ticket |
| `meter_id` | uuid | Must match ticket |
| `reading_value` | string | Numeric reading as typed by worker |
| `captured_at_device` | ISO-8601 | Device time at capture |
| `idempotency_key` | uuid | **New UUID per capture attempt**; replays return same row |
| `client_device_id` | string | optional stable device id |
| `app_build` | string | optional app version |
| `image` | file | Meter photo (JPEG/PNG) |

### 200 OK

`{ reading: { ...row }, idempotent_replay: boolean }`

### 409 Conflict — `duplicate_meter_window`

Another final reading already exists for this meter and window (first commit wins).

```json
{
  "error": "duplicate_meter_window",
  "winner": {
    "id": "uuid",
    "capturedByUserId": "uuid",
    "receivedAtServer": "2026-04-03T12:00:00.000Z"
  },
  "message": "This meter already has a final reading for this window."
}
```

### 409 Conflict — `duplicate_image`

Same `image_sha256` already stored for a non-voided reading in this tenant.

```json
{
  "error": "duplicate_image",
  "winner": { "priorReadingId": "uuid" },
  "message": "This image was already submitted (non-voided)."
}
```

## Society admin: void reading (enables recapture)

`PATCH /v1/readings/:id/void` with `{ "reason": "..." }`. Sets status to `voided`; partial unique index allows a new **final** row for the same meter+window.

## Exports

- `GET /v1/exports/readings.xlsx?reading_window_id=<uuid>`
- `GET /v1/exports/readings.pdf?reading_window_id=<uuid>`

## Super admin

- `GET /v1/super/tenants`
- `POST /v1/super/tenants` `{ name, slug }`
- `GET /v1/super/crash-reports?limit=100`
- `POST /v1/super/break-glass` `{ tenant_id, reason }` — audit log only; no data dump in MVP

## Client crashes

`POST /v1/client/crash-reports` `{ body_json, app_build?, platform? }` (any authenticated user).
