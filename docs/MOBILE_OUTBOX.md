# Mobile outbox: offline queue, idempotency, retries

## Local queue (SQLite)

Each **capture job** is one row:

| Column | Purpose |
|--------|--------|
| `local_id` | Auto PK |
| `idempotency_key` | UUID generated **once** when user confirms capture (never regenerated on retry) |
| `status` | `pending` \| `uploading` \| `done` \| `failed` |
| `payload_json` | meter_id, reading_window_id, reading_value, captured_at_device ISO, capture_ticket, client_device_id, app_build |
| `image_uri` | Local file path from camera-only capture |
| `attempt_count` | For exponential backoff |
| `last_error` | Server message or network error |
| `created_at` | Local timestamp |

## Rules

1. **Idempotency**: Generate `idempotency_key` when the user taps **Submit** (or auto-submit after photo + value). Retries **must** reuse the same key so the server returns 200 with the original reading instead of creating duplicates.
2. **Ordering**: FIFO per device is fine; parallel uploads possible if you cap concurrency (e.g. 2).
3. **Backoff**: On network error or 5xx: `delay = min(60s, 2^attempt * 2s)` jitter. On **409** `duplicate_meter_window`: mark job `failed` and surface conflict UI (do not retry blindly). On **409** `duplicate_image`: fail + alert (possible replay).
4. **Ticket expiry**: If server returns 401/403 on ticket, prompt user to **refresh manifest** online before retry.
5. **Camera-only**: Use platform camera intent; do not allow gallery for the meter image in v1.

## Sync trigger

- Foreground: on app resume and after each successful job.
- Background: OS-permitted background fetch / WorkManager (platform-specific).

## API_BASE

Configure `API_BASE` (e.g. `https://api.yourdomain.com`) per build flavor.
