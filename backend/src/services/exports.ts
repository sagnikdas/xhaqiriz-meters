import { and, eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Db } from "../db/index.js";
import * as schema from "../db/schema.js";

export async function exportReadingsXlsx(db: Db, tenantId: string, readingWindowId: string) {
  const rows = await db
    .select({
      readingId: schema.meterReadings.id,
      readingValue: schema.meterReadings.readingValue,
      capturedAtDevice: schema.meterReadings.capturedAtDevice,
      receivedAtServer: schema.meterReadings.receivedAtServer,
      status: schema.meterReadings.status,
      integrityFlags: schema.meterReadings.integrityFlags,
      meterLabel: schema.meters.label,
      meterType: schema.meters.meterType,
      meterPublicId: schema.meters.publicId,
      zoneName: schema.zones.name,
      buildingName: schema.buildings.name,
      capturedByName: schema.users.displayName,
      capturedByEmail: schema.users.email,
      windowLabel: schema.readingWindows.label,
    })
    .from(schema.meterReadings)
    .innerJoin(schema.meters, eq(schema.meterReadings.meterId, schema.meters.id))
    .innerJoin(schema.zones, eq(schema.meters.zoneId, schema.zones.id))
    .innerJoin(schema.buildings, eq(schema.meters.buildingId, schema.buildings.id))
    .innerJoin(schema.users, eq(schema.meterReadings.capturedByUserId, schema.users.id))
    .innerJoin(
      schema.readingWindows,
      eq(schema.meterReadings.readingWindowId, schema.readingWindows.id)
    )
    .where(
      and(
        eq(schema.meterReadings.tenantId, tenantId),
        eq(schema.meterReadings.readingWindowId, readingWindowId)
      )
    );

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Readings");
  ws.columns = [
    { header: "Reading ID", key: "readingId", width: 38 },
    { header: "Window", key: "windowLabel", width: 14 },
    { header: "Building", key: "buildingName", width: 20 },
    { header: "Zone", key: "zoneName", width: 16 },
    { header: "Meter label", key: "meterLabel", width: 24 },
    { header: "Meter public ID", key: "meterPublicId", width: 38 },
    { header: "Type", key: "meterType", width: 10 },
    { header: "Reading", key: "readingValue", width: 14 },
    { header: "Captured at (device)", key: "capturedAtDevice", width: 22 },
    { header: "Received at (server)", key: "receivedAtServer", width: 22 },
    { header: "Captured by", key: "capturedByName", width: 20 },
    { header: "Captured by email", key: "capturedByEmail", width: 28 },
    { header: "Status", key: "status", width: 12 },
    { header: "Integrity flags", key: "integrityFlags", width: 28 },
  ];
  for (const r of rows) {
    ws.addRow({
      ...r,
      capturedAtDevice: r.capturedAtDevice?.toISOString(),
      receivedAtServer: r.receivedAtServer?.toISOString(),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function exportReadingsPdf(db: Db, tenantId: string, readingWindowId: string) {
  const rows = await db
    .select({
      readingValue: schema.meterReadings.readingValue,
      capturedAtDevice: schema.meterReadings.capturedAtDevice,
      status: schema.meterReadings.status,
      meterLabel: schema.meters.label,
      meterType: schema.meters.meterType,
      zoneName: schema.zones.name,
      buildingName: schema.buildings.name,
      capturedByName: schema.users.displayName,
      windowLabel: schema.readingWindows.label,
    })
    .from(schema.meterReadings)
    .innerJoin(schema.meters, eq(schema.meterReadings.meterId, schema.meters.id))
    .innerJoin(schema.zones, eq(schema.meters.zoneId, schema.zones.id))
    .innerJoin(schema.buildings, eq(schema.meters.buildingId, schema.buildings.id))
    .innerJoin(schema.users, eq(schema.meterReadings.capturedByUserId, schema.users.id))
    .innerJoin(
      schema.readingWindows,
      eq(schema.meterReadings.readingWindowId, schema.readingWindows.id)
    )
    .where(
      and(
        eq(schema.meterReadings.tenantId, tenantId),
        eq(schema.meterReadings.readingWindowId, readingWindowId)
      )
    );

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([612, 792]);
  const margin = 50;
  let y = 760;
  const line = (text: string, size = 10, f = font) => {
    if (y < margin + 40) {
      page = pdf.addPage([612, 792]);
      y = 760;
    }
    page.drawText(text, { x: margin, y, size, font: f, color: rgb(0, 0, 0) });
    y -= size + 4;
  };

  const winLabel = rows[0]?.windowLabel ?? "Window";
  line(`Meter readings — ${winLabel}`, 14, bold);
  line(`Total rows: ${rows.length}`, 10);
  line("", 8);
  for (const r of rows) {
    line(
      `${r.buildingName} / ${r.zoneName} — ${r.meterLabel} (${r.meterType}) — ${r.readingValue} — ${r.status} — ${r.capturedByName} — ${r.capturedAtDevice.toISOString()}`
    );
  }
  return Buffer.from(await pdf.save());
}
