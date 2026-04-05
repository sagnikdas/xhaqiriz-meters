# Super-admin dashboard (MVP scope)

## API capabilities (implemented)

- **Tenants**: `GET/POST /v1/super/tenants` — create societies, list all.
- **Crash reports**: `GET /v1/super/crash-reports` — JSON payloads from mobile `POST /v1/client/crash-reports`.
- **Break-glass audit**: `POST /v1/super/break-glass` — logs reason + super admin id; **does not** expose tenant PII by itself. Use before any future “support view” UI.

## Tenant isolation

- All society-scoped tables include `tenant_id`.
- JWT carries `tenant_id` for non–super-admin users; API handlers use `requireTenant()` for society routes.
- Object storage keys are prefixed `${tenantId}/...`.

## Recommended production additions

- **Sentry** (or similar) in mobile + API with `tenant_id`, `user_id` hash, `app_build` tags; scrub PII in beforeSend.
- **Structured logs** (JSON) with `request_id`, `tenant_id`, route, status.
- **Break-glass UI**: require re-auth + reason; list recent `break_glass_access_log` entries for compliance.

## Fraud / integrity (v1)

Server sets `integrity_flags` on readings, e.g. `device_time_skew_ms:<n>` when device time differs from server beyond `TIME_SKEW_WARN_MS` (default 10 minutes).

- Duplicate **image hash** (tenant-scoped, non-voided) → **409** `duplicate_image`.
- **Camera-only** is enforced in the mobile app (not cryptographically provable on rooted devices).

Perceptual hashing is deferred (see plan).
