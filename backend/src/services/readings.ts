import { createHash, randomUUID } from "node:crypto";
import { and, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import * as schema from "../db/schema.js";
import { verifyCaptureTicket } from "../lib/jwt.js";
import { saveImage } from "../storage/local.js";

const TIME_SKEW_WARN_MS = Number(process.env.TIME_SKEW_WARN_MS ?? 10 * 60 * 1000);

export function sha256Buffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export type SubmitReadingInput = {
  db: Db;
  tenantId: string;
  userId: string;
  captureTicketJwt: string;
  readingWindowId: string;
  meterId: string;
  readingValue: string;
  capturedAtDevice: Date;
  idempotencyKey: string;
  imageBuffer: Buffer;
  clientDeviceId?: string;
  appBuild?: string;
};

export class ReadingConflictError extends Error {
  constructor(
    public code: "duplicate_meter_window" | "duplicate_image",
    public winner?: Record<string, unknown>
  ) {
    super(code);
    this.name = "ReadingConflictError";
  }
}

export async function submitReading(input: SubmitReadingInput) {
  const ticket = verifyCaptureTicket(input.captureTicketJwt);
  if (ticket.tenant_id !== input.tenantId) {
    throw new Error("ticket_tenant_mismatch");
  }
  if (ticket.sub !== input.userId) {
    throw new Error("ticket_user_mismatch");
  }
  if (ticket.meter_id !== input.meterId) {
    throw new Error("ticket_meter_mismatch");
  }
  if (ticket.reading_window_id !== input.readingWindowId) {
    throw new Error("ticket_window_mismatch");
  }

  const [meter] = await input.db
    .select()
    .from(schema.meters)
    .where(
      and(
        eq(schema.meters.id, input.meterId),
        eq(schema.meters.tenantId, input.tenantId),
        sql`${schema.meters.retiredAt} IS NULL`
      )
    )
    .limit(1);
  if (!meter) throw new Error("meter_not_found");
  if (meter.zoneId !== ticket.zone_id) {
    throw new Error("ticket_zone_mismatch");
  }

  const [windowRow] = await input.db
    .select()
    .from(schema.readingWindows)
    .where(
      and(
        eq(schema.readingWindows.id, input.readingWindowId),
        eq(schema.readingWindows.tenantId, input.tenantId)
      )
    )
    .limit(1);
  if (!windowRow) throw new Error("window_not_found");
  const now = new Date();
  if (
    input.capturedAtDevice < windowRow.startsAt ||
    input.capturedAtDevice > windowRow.endsAt
  ) {
    throw new Error("capture_outside_window");
  }

  const existingIdem = await input.db
    .select()
    .from(schema.meterReadings)
    .where(
      and(
        eq(schema.meterReadings.tenantId, input.tenantId),
        eq(schema.meterReadings.idempotencyKey, input.idempotencyKey)
      )
    )
    .limit(1);
  if (existingIdem.length) {
    return { reading: existingIdem[0], idempotentReplay: true as const };
  }

  const imageSha = sha256Buffer(input.imageBuffer);
  const dupImage = await input.db
    .select({ id: schema.meterReadings.id })
    .from(schema.meterReadings)
    .where(
      and(
        eq(schema.meterReadings.tenantId, input.tenantId),
        eq(schema.meterReadings.imageSha256, imageSha),
        ne(schema.meterReadings.status, "voided")
      )
    )
    .limit(1);
  if (dupImage.length) {
    throw new ReadingConflictError("duplicate_image", {
      priorReadingId: dupImage[0].id,
    });
  }

  const flags: string[] = [];
  const skew = Math.abs(now.getTime() - input.capturedAtDevice.getTime());
  if (skew > TIME_SKEW_WARN_MS) {
    flags.push(`device_time_skew_ms:${skew}`);
  }

  const readingId = randomUUID();
  const objectKey = await saveImage(input.tenantId, readingId, input.imageBuffer);

  try {
    const [row] = await input.db
      .insert(schema.meterReadings)
      .values({
        id: readingId,
        tenantId: input.tenantId,
        meterId: input.meterId,
        readingWindowId: input.readingWindowId,
        capturedByUserId: input.userId,
        readingValue: input.readingValue,
        capturedAtDevice: input.capturedAtDevice,
        imageObjectKey: objectKey,
        imageSha256: imageSha,
        idempotencyKey: input.idempotencyKey,
        clientDeviceId: input.clientDeviceId ?? null,
        appBuild: input.appBuild ?? null,
        status: "final",
        integrityFlags: flags.length ? flags.join(",") : null,
      })
      .returning();
    return { reading: row, idempotentReplay: false as const };
  } catch (e: unknown) {
    const err = e as { code?: string };
    if (err.code === "23505") {
      const winner = await input.db
        .select({
          id: schema.meterReadings.id,
          capturedByUserId: schema.meterReadings.capturedByUserId,
          receivedAtServer: schema.meterReadings.receivedAtServer,
        })
        .from(schema.meterReadings)
        .where(
          and(
            eq(schema.meterReadings.tenantId, input.tenantId),
            eq(schema.meterReadings.meterId, input.meterId),
            eq(schema.meterReadings.readingWindowId, input.readingWindowId),
            eq(schema.meterReadings.status, "final")
          )
        )
        .limit(1);
      if (winner.length) {
        throw new ReadingConflictError("duplicate_meter_window", winner[0]);
      }
    }
    throw e;
  }
}
