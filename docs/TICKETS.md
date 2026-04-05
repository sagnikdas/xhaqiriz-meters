# Offline capture tickets (manifest)

## QR payload

Encode **`meter_public_id`** (UUID) in the QR. The app calls `GET /v1/worker/meters/by-public/:publicId` when online, or uses prefetched manifest rows offline.

## Capture ticket JWT

Each ticket is a short-lived JWT (`typ: "capture"`) with claims:

| Claim | Meaning |
|--------|--------|
| `sub` | Worker user id |
| `tenant_id` | Society |
| `meter_id` | Internal meter id |
| `reading_window_id` | Active billing window |
| `zone_id` | Zone containing the meter (must match meter.zone_id) |
| `jti` | Unique ticket id (nonce) |

Submission **`POST /v1/worker/readings`** must include header or field `X-Capture-Ticket: <jwt>`.

## Prefetch manifest (offline shift)

`GET /v1/worker/manifest?reading_window_id=<uuid>` returns one ticket per meter in **zones assigned** to the worker. Workers should call this on Wi‑Fi before going offline. Tickets default TTL **24h** (configurable server-side).

## Validation on upload

Server verifies JWT signature, expiry, `tenant_id` matches meter, `meter_id` matches body, `reading_window_id` matches body, `sub` matches authenticated user, and `zone_id` matches `meters.zone_id`.

## Corner case: no prefetch

If a worker has no tickets offline, they must obtain connectivity briefly to fetch manifest or single-use flow: scan QR online to mint ticket (future: ephemeral mint endpoint). MVP relies on **manifest prefetch**.
