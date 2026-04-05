import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { hashPassword, verifyPassword } from "./lib/password.js";
import { signAccessToken } from "./lib/jwt.js";
import { authMiddleware, requireRole, requireTenant } from "./middleware/auth.js";
import { buildWorkerManifest } from "./services/manifest.js";
import { ReadingConflictError, submitReading } from "./services/readings.js";
import { exportReadingsPdf, exportReadingsXlsx } from "./services/exports.js";
import { randomUUID } from "node:crypto";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: "*",
    allowHeaders: ["Authorization", "Content-Type", "X-Capture-Ticket"],
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.get("/health", (c) => c.json({ ok: true }));

/** ---------- Public auth ---------- */
app.post("/v1/auth/login", async (c) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(
    await c.req.json()
  );
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, body.data.email))
    .limit(1);
  if (!user || !(await verifyPassword(body.data.password, user.passwordHash))) {
    return c.json({ error: "invalid_credentials" }, 401);
  }
  const token = signAccessToken({
    sub: user.id,
    role: user.role,
    tenantId: user.tenantId,
    email: user.email,
  });
  return c.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      display_name: user.displayName,
      role: user.role,
      tenant_id: user.tenantId,
    },
  });
});

const authed = new Hono();
authed.use("*", authMiddleware);

/** ---------- Super admin ---------- */
authed.post("/v1/super/tenants", requireRole("super_admin"), async (c) => {
  const body = z.object({ name: z.string().min(1), slug: z.string().min(1) }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [row] = await db.insert(schema.tenants).values(body.data).returning();
  return c.json(row);
});

authed.get("/v1/super/tenants", requireRole("super_admin"), async (c) => {
  const rows = await db.select().from(schema.tenants);
  return c.json(rows);
});

authed.get("/v1/super/crash-reports", requireRole("super_admin"), async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? 100), 500);
  const rows = await db
    .select()
    .from(schema.clientCrashReports)
    .orderBy(desc(schema.clientCrashReports.createdAt))
    .limit(limit);
  return c.json(rows);
});

authed.post("/v1/super/break-glass", requireRole("super_admin"), async (c) => {
  const a = c.get("authed");
  const body = z
    .object({ tenant_id: z.string().uuid(), reason: z.string().min(3) })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  await db.insert(schema.breakGlassAccessLog).values({
    superAdminUserId: a.userId,
    tenantId: body.data.tenant_id,
    reason: body.data.reason,
  });
  await db.insert(schema.auditLog).values({
    tenantId: body.data.tenant_id,
    actorUserId: a.userId,
    action: "break_glass",
    entityType: "tenant",
    entityId: body.data.tenant_id,
    payloadJson: JSON.stringify({ reason: body.data.reason }),
  });
  return c.json({ ok: true });
});

/** ---------- Society admin: structure ---------- */
authed.post("/v1/buildings", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const body = z.object({ name: z.string().min(1) }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [row] = await db
    .insert(schema.buildings)
    .values({ tenantId, name: body.data.name })
    .returning();
  return c.json(row);
});

authed.get("/v1/buildings", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const rows = await db.select().from(schema.buildings).where(eq(schema.buildings.tenantId, tenantId));
  return c.json(rows);
});

authed.post("/v1/zones", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const body = z
    .object({ building_id: z.string().uuid(), name: z.string().min(1) })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [b] = await db
    .select()
    .from(schema.buildings)
    .where(and(eq(schema.buildings.id, body.data.building_id), eq(schema.buildings.tenantId, tenantId)))
    .limit(1);
  if (!b) return c.json({ error: "building_not_found" }, 404);
  const [row] = await db
    .insert(schema.zones)
    .values({
      tenantId,
      buildingId: body.data.building_id,
      name: body.data.name,
    })
    .returning();
  return c.json(row);
});

authed.get("/v1/zones", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const rows = await db.select().from(schema.zones).where(eq(schema.zones.tenantId, tenantId));
  return c.json(rows);
});

authed.post("/v1/meters", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const body = z
    .object({
      building_id: z.string().uuid(),
      zone_id: z.string().uuid(),
      label: z.string().min(1),
      meter_type: z.enum(["water", "electric"]),
      unit: z.string().optional(),
      public_id: z.string().uuid().optional(),
    })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const publicId = body.data.public_id ?? randomUUID();
  const [row] = await db
    .insert(schema.meters)
    .values({
      tenantId,
      buildingId: body.data.building_id,
      zoneId: body.data.zone_id,
      publicId,
      label: body.data.label,
      meterType: body.data.meter_type,
      unit: body.data.unit ?? "units",
    })
    .returning();
  return c.json(row);
});

authed.get("/v1/meters", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const rows = await db.select().from(schema.meters).where(eq(schema.meters.tenantId, tenantId));
  return c.json(rows);
});

authed.post("/v1/reading-windows", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const body = z
    .object({
      label: z.string().min(1),
      starts_at: z.string().datetime(),
      ends_at: z.string().datetime(),
    })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [row] = await db
    .insert(schema.readingWindows)
    .values({
      tenantId,
      label: body.data.label,
      startsAt: new Date(body.data.starts_at),
      endsAt: new Date(body.data.ends_at),
    })
    .returning();
  return c.json(row);
});

authed.get("/v1/reading-windows", requireRole("society_admin", "auditor", "field_worker"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const rows = await db
    .select()
    .from(schema.readingWindows)
    .where(eq(schema.readingWindows.tenantId, tenantId));
  return c.json(rows);
});

authed.post("/v1/users", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const body = z
    .object({
      email: z.string().email(),
      password: z.string().min(8),
      display_name: z.string().min(1),
      role: z.enum(["society_admin", "field_worker", "auditor"]),
      zone_ids: z.array(z.string().uuid()).optional(),
    })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const ph = await hashPassword(body.data.password);
  const [user] = await db
    .insert(schema.users)
    .values({
      tenantId,
      email: body.data.email,
      passwordHash: ph,
      displayName: body.data.display_name,
      role: body.data.role,
    })
    .returning();
  if (body.data.zone_ids?.length && body.data.role === "field_worker") {
    for (const zid of body.data.zone_ids) {
      await db.insert(schema.userZoneAssignments).values({ userId: user.id, zoneId: zid });
    }
  }
  return c.json({
    id: user.id,
    email: user.email,
    display_name: user.displayName,
    role: user.role,
  });
});

authed.patch("/v1/users/:id/zones", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const userId = c.req.param("id")!;
  const body = z.object({ zone_ids: z.array(z.string().uuid()) }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const [u] = await db
    .select()
    .from(schema.users)
    .where(and(eq(schema.users.id, userId), eq(schema.users.tenantId, tenantId)))
    .limit(1);
  if (!u) return c.json({ error: "user_not_found" }, 404);
  await db.delete(schema.userZoneAssignments).where(eq(schema.userZoneAssignments.userId, userId));
  for (const zid of body.data.zone_ids) {
    await db.insert(schema.userZoneAssignments).values({ userId, zoneId: zid });
  }
  return c.json({ ok: true });
});

authed.get("/v1/readings", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const windowId = c.req.query("reading_window_id");
  if (!windowId) return c.json({ error: "reading_window_id_required" }, 400);
  const rows = await db
    .select({
      id: schema.meterReadings.id,
      meterId: schema.meterReadings.meterId,
      readingWindowId: schema.meterReadings.readingWindowId,
      readingValue: schema.meterReadings.readingValue,
      capturedAtDevice: schema.meterReadings.capturedAtDevice,
      receivedAtServer: schema.meterReadings.receivedAtServer,
      status: schema.meterReadings.status,
      integrityFlags: schema.meterReadings.integrityFlags,
      capturedByUserId: schema.meterReadings.capturedByUserId,
      meterLabel: schema.meters.label,
      meterPublicId: schema.meters.publicId,
    })
    .from(schema.meterReadings)
    .innerJoin(schema.meters, eq(schema.meterReadings.meterId, schema.meters.id))
    .where(
      and(
        eq(schema.meterReadings.tenantId, tenantId),
        eq(schema.meterReadings.readingWindowId, windowId)
      )
    );
  return c.json(rows);
});

authed.patch("/v1/readings/:id/void", requireRole("society_admin"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const id = c.req.param("id")!;
  const body = z.object({ reason: z.string().min(3) }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  const a = c.get("authed");
  const [existing] = await db
    .select()
    .from(schema.meterReadings)
    .where(and(eq(schema.meterReadings.id, id), eq(schema.meterReadings.tenantId, tenantId)))
    .limit(1);
  if (!existing) return c.json({ error: "not_found" }, 404);
  if (existing.status !== "final") return c.json({ error: "already_void_or_superseded" }, 400);
  const [updated] = await db
    .update(schema.meterReadings)
    .set({
      status: "voided",
      voidReason: body.data.reason,
      voidedAt: new Date(),
      voidedByUserId: a.userId,
    })
    .where(eq(schema.meterReadings.id, id))
    .returning();
  await db.insert(schema.auditLog).values({
    tenantId,
    actorUserId: a.userId,
    action: "void_reading",
    entityType: "meter_reading",
    entityId: id,
    payloadJson: JSON.stringify({ reason: body.data.reason }),
  });
  return c.json(updated);
});

authed.get("/v1/exports/readings.xlsx", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const windowId = c.req.query("reading_window_id");
  if (!windowId) return c.json({ error: "reading_window_id_required" }, 400);
  const buf = await exportReadingsXlsx(db, tenantId, windowId);
  c.header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  c.header("Content-Disposition", `attachment; filename="readings-${windowId}.xlsx"`);
  return c.body(buf);
});

authed.get("/v1/exports/readings.pdf", requireRole("society_admin", "auditor"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const windowId = c.req.query("reading_window_id");
  if (!windowId) return c.json({ error: "reading_window_id_required" }, 400);
  const buf = await exportReadingsPdf(db, tenantId, windowId);
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `attachment; filename="readings-${windowId}.pdf"`);
  return c.body(buf);
});

/** ---------- Field worker ---------- */
authed.get("/v1/worker/manifest", requireRole("field_worker"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const a = c.get("authed");
  const windowId = c.req.query("reading_window_id");
  if (!windowId) return c.json({ error: "reading_window_id_required" }, 400);
  try {
    const m = await buildWorkerManifest(db, tenantId, a.userId, windowId);
    return c.json(m);
  } catch (e) {
    if ((e as Error).message === "window_not_found") return c.json({ error: "window_not_found" }, 404);
    throw e;
  }
});

authed.get("/v1/worker/meters/by-public/:publicId", requireRole("field_worker"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const publicId = c.req.param("publicId")!;
  const [m] = await db
    .select()
    .from(schema.meters)
    .where(and(eq(schema.meters.publicId, publicId), eq(schema.meters.tenantId, tenantId)))
    .limit(1);
  if (!m) return c.json({ error: "meter_not_found" }, 404);
  return c.json({
    meter_id: m.id,
    meter_public_id: m.publicId,
    label: m.label,
    meter_type: m.meterType,
    zone_id: m.zoneId,
    unit: m.unit,
  });
});

authed.post("/v1/worker/readings", requireRole("field_worker"), async (c) => {
  const tenantId = requireTenant(c);
  if (tenantId instanceof Response) return tenantId;
  const a = c.get("authed");
  const ticket = c.req.header("x-capture-ticket") ?? c.req.header("X-Capture-Ticket");
  if (!ticket) return c.json({ error: "capture_ticket_required" }, 400);

  const body = await c.req.parseBody();
  const readingWindowId = String(body.reading_window_id ?? "");
  const meterId = String(body.meter_id ?? "");
  const readingValue = String(body.reading_value ?? "");
  const capturedAtDevice = String(body.captured_at_device ?? "");
  const idempotencyKey = String(body.idempotency_key ?? "");
  const clientDeviceId = body.client_device_id ? String(body.client_device_id) : undefined;
  const appBuild = body.app_build ? String(body.app_build) : undefined;
  const image = body.image;
  if (!(image instanceof File)) return c.json({ error: "image_required" }, 400);
  const buf = Buffer.from(await image.arrayBuffer());

  try {
    const result = await submitReading({
      db,
      tenantId,
      userId: a.userId,
      captureTicketJwt: ticket,
      readingWindowId,
      meterId,
      readingValue,
      capturedAtDevice: new Date(capturedAtDevice),
      idempotencyKey,
      imageBuffer: buf,
      clientDeviceId,
      appBuild,
    });
    return c.json({
      reading: result.reading,
      idempotent_replay: result.idempotentReplay,
    });
  } catch (e) {
    if (e instanceof ReadingConflictError) {
      return c.json(
        {
          error: e.code,
          winner: e.winner,
          message:
            e.code === "duplicate_meter_window"
              ? "This meter already has a final reading for this window."
              : "This image was already submitted (non-voided).",
        },
        409
      );
    }
    const msg = (e as Error).message;
    const map: Record<string, number> = {
      ticket_tenant_mismatch: 403,
      ticket_user_mismatch: 403,
      ticket_meter_mismatch: 400,
      ticket_window_mismatch: 400,
      ticket_zone_mismatch: 403,
      meter_not_found: 404,
      window_not_found: 404,
      capture_outside_window: 400,
    };
    const status = (map[msg] ?? 400) as 400 | 403 | 404;
    return c.json({ error: msg }, status);
  }
});

/** ---------- Crash reports (any authed user) ---------- */
authed.post("/v1/client/crash-reports", async (c) => {
  const a = c.get("authed");
  const body = z
    .object({
      body_json: z.record(z.unknown()),
      app_build: z.string().optional(),
      platform: z.string().optional(),
    })
    .safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "invalid_body" }, 400);
  await db.insert(schema.clientCrashReports).values({
    tenantId: a.tenantId,
    userId: a.userId,
    appBuild: body.data.app_build ?? null,
    platform: body.data.platform ?? null,
    bodyJson: JSON.stringify(body.data.body_json),
  });
  return c.json({ ok: true });
});

app.route("/", authed);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`meters-api listening on http://localhost:${info.port}`);
});
