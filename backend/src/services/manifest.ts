import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { randomUUID } from "node:crypto";
import { signCaptureTicket } from "../lib/jwt.js";

const TICKET_TTL_SEC = Number(process.env.CAPTURE_TICKET_TTL_SEC ?? 86400);

export async function buildWorkerManifest(
  db: Db,
  tenantId: string,
  userId: string,
  readingWindowId: string
) {
  const zones = await db
    .select({ zoneId: schema.userZoneAssignments.zoneId })
    .from(schema.userZoneAssignments)
    .where(eq(schema.userZoneAssignments.userId, userId));
  const zoneIds = zones.map((z) => z.zoneId);
  if (!zoneIds.length) {
    return { reading_window_id: readingWindowId, meters: [] as Array<Record<string, unknown>> };
  }

  const [win] = await db
    .select()
    .from(schema.readingWindows)
    .where(
      and(
        eq(schema.readingWindows.id, readingWindowId),
        eq(schema.readingWindows.tenantId, tenantId)
      )
    )
    .limit(1);
  if (!win) throw new Error("window_not_found");

  const meterRows = await db
    .select({
      id: schema.meters.id,
      publicId: schema.meters.publicId,
      label: schema.meters.label,
      meterType: schema.meters.meterType,
      zoneId: schema.meters.zoneId,
      unit: schema.meters.unit,
    })
    .from(schema.meters)
    .where(
      and(
        eq(schema.meters.tenantId, tenantId),
        inArray(schema.meters.zoneId, zoneIds),
        sql`${schema.meters.retiredAt} IS NULL`
      )
    );

  const meters = meterRows.map((m) => ({
    meter_id: m.id,
    meter_public_id: m.publicId,
    label: m.label,
    meter_type: m.meterType,
    zone_id: m.zoneId,
    unit: m.unit,
    capture_ticket: signCaptureTicket(
      {
        typ: "capture",
        sub: userId,
        tenant_id: tenantId,
        meter_id: m.id,
        reading_window_id: readingWindowId,
        jti: randomUUID(),
        zone_id: m.zoneId,
      },
      TICKET_TTL_SEC
    ),
    capture_ticket_expires_in_sec: TICKET_TTL_SEC,
  }));

  return { reading_window_id: readingWindowId, meters };
}
