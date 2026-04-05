# Domain: reading windows, uniqueness, corrections

## ReadingWindow

Each society (`tenant`) defines billing cycles as **reading windows** (e.g. calendar month `2026-04`).

- `starts_at` / `ends_at` bound inclusive capture eligibility for workers.
- Admins create windows before field work; workers target the **active** window.

## Uniqueness (no duplicate final reading per meter per window)

- At most one **final** `meter_reading` per `(tenant_id, meter_id, reading_window_id)`.
- Policy: **first successful commit wins**. Later submissions receive HTTP `409` with winner metadata.
- **Idempotency**: same client `idempotency_key` replay returns `200` with the same reading (no duplicate row).

## Corrections and voids

- **Void** (`status = voided`): manager-only. Reading no longer counts toward exports; slot is free for a **recapture** only if business rules allow—here we allow one active final per window, so after void the meter+window can accept a new final reading (implemented as: voided rows excluded from unique index via partial unique index on `final` only).

Actually partial unique index: `UNIQUE (tenant_id, meter_id, reading_window_id) WHERE status = 'final'` — if we void, we need another final. So we have multiple rows per meter+window over time but only one `final`. Good.

- **Correction chain**: optional `supersedes_reading_id` for audit lineage when replacing after void.

## Anti-replay (readings)

- Submission must include valid **capture_ticket** JWT bound to `meter_id`, `reading_window_id`, `user_id`, `tenant_id`.
- Offline: workers prefetch **manifest** of signed tickets for assigned zones.
