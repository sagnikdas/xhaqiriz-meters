import {
  pgTable,
  text,
  timestamp,
  uuid,
  numeric,
  boolean,
  integer,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const userRoleEnum = pgEnum("user_role", [
  "super_admin",
  "society_admin",
  "field_worker",
  "auditor",
]);

export const meterTypeEnum = pgEnum("meter_type", ["water", "electric"]);

export const readingStatusEnum = pgEnum("reading_status", [
  "final",
  "voided",
  "superseded",
]);

/** Society / apartment complex */
export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id), // null for super_admin
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    role: userRoleEnum("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("users_tenant_idx").on(t.tenantId)]
);

export const buildings = pgTable(
  "buildings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id)
      .notNull(),
    name: text("name").notNull(),
  },
  (t) => [index("buildings_tenant_idx").on(t.tenantId)]
);

export const zones = pgTable(
  "zones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id)
      .notNull(),
    buildingId: uuid("building_id")
      .references(() => buildings.id)
      .notNull(),
    name: text("name").notNull(),
  },
  (t) => [index("zones_tenant_idx").on(t.tenantId)]
);

/** Worker may only capture in assigned zones (enforced in manifest + optional API check). */
export const userZoneAssignments = pgTable(
  "user_zone_assignments",
  {
    userId: uuid("user_id")
      .references(() => users.id)
      .notNull(),
    zoneId: uuid("zone_id")
      .references(() => zones.id)
      .notNull(),
  },
  (t) => [
    uniqueIndex("user_zone_unique").on(t.userId, t.zoneId),
    index("user_zone_user_idx").on(t.userId),
  ]
);

/**
 * Meter identity for QR: `publicId` is embedded in QR (UUID v4).
 * Scan resolves meter; optional secret rotation via `qrSecretVersion` in JWT later.
 */
export const meters = pgTable(
  "meters",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id)
      .notNull(),
    buildingId: uuid("building_id")
      .references(() => buildings.id)
      .notNull(),
    zoneId: uuid("zone_id")
      .references(() => zones.id)
      .notNull(),
    publicId: uuid("public_id").notNull().unique(),
    label: text("label").notNull(),
    meterType: meterTypeEnum("meter_type").notNull(),
    unit: text("unit").notNull().default("units"),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("meters_tenant_idx").on(t.tenantId),
    index("meters_zone_idx").on(t.zoneId),
  ]
);

/**
 * Billing / capture window (e.g. April 2026). First final reading per meter wins.
 */
export const readingWindows = pgTable(
  "reading_windows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id)
      .notNull(),
    label: text("label").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("reading_window_tenant_label").on(t.tenantId, t.label),
    index("reading_windows_tenant_idx").on(t.tenantId),
  ]
);

export const meterReadings = pgTable(
  "meter_readings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .references(() => tenants.id)
      .notNull(),
    meterId: uuid("meter_id")
      .references(() => meters.id)
      .notNull(),
    readingWindowId: uuid("reading_window_id")
      .references(() => readingWindows.id)
      .notNull(),
    capturedByUserId: uuid("captured_by_user_id")
      .references(() => users.id)
      .notNull(),
    readingValue: numeric("reading_value", { precision: 20, scale: 6 }).notNull(),
    capturedAtDevice: timestamp("captured_at_device", { withTimezone: true }).notNull(),
    receivedAtServer: timestamp("received_at_server", { withTimezone: true })
      .defaultNow()
      .notNull(),
    imageObjectKey: text("image_object_key").notNull(),
    imageSha256: text("image_sha256").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    clientDeviceId: text("client_device_id"),
    appBuild: text("app_build"),
    status: readingStatusEnum("status").notNull().default("final"),
    voidReason: text("void_reason"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedByUserId: uuid("voided_by_user_id").references(() => users.id),
    supersedesReadingId: uuid("supersedes_reading_id"),
    /** Server-side fraud / integrity flags (JSON string or comma-separated codes). */
    integrityFlags: text("integrity_flags"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("meter_readings_idempotency").on(t.tenantId, t.idempotencyKey),
    uniqueIndex("meter_readings_one_final_per_meter_window")
      .on(t.tenantId, t.meterId, t.readingWindowId)
      .where(sql`${t.status} = 'final'`),
    index("meter_readings_tenant_window_idx").on(t.tenantId, t.readingWindowId),
    index("meter_readings_image_hash_idx").on(t.imageSha256),
  ]
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    payloadJson: text("payload_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("audit_tenant_idx").on(t.tenantId)]
);

/** Super-admin: client crash / diagnostic reports (mobile app posts here). */
export const clientCrashReports = pgTable(
  "client_crash_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id),
    userId: uuid("user_id").references(() => users.id),
    appBuild: text("app_build"),
    platform: text("platform"),
    bodyJson: text("body_json").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("crash_tenant_idx").on(t.tenantId)]
);

/** Break-glass: super_admin access to tenant data logged here. */
export const breakGlassAccessLog = pgTable("break_glass_access_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  superAdminUserId: uuid("super_admin_user_id")
    .references(() => users.id)
    .notNull(),
  tenantId: uuid("tenant_id")
    .references(() => tenants.id)
    .notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
