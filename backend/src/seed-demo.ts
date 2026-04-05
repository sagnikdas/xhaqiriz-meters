import "dotenv/config";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { hashPassword } from "./lib/password.js";

async function main() {
  const existing = await db.select().from(schema.tenants).where(eq(schema.tenants.slug, "demo-society")).limit(1);
  if (existing.length) {
    console.log("Demo already seeded.");
    return;
  }

  const [tenant] = await db
    .insert(schema.tenants)
    .values({ name: "Demo Society", slug: "demo-society" })
    .returning();

  const adminPass = await hashPassword("DemoPass123!");
  const workerPass = await hashPassword("DemoPass123!");

  await db.insert(schema.users).values({
    tenantId: tenant.id,
    email: "manager@demo.local",
    passwordHash: adminPass,
    displayName: "Building Manager",
    role: "society_admin",
  });

  const [worker] = await db
    .insert(schema.users)
    .values({
      tenantId: tenant.id,
      email: "worker@demo.local",
      passwordHash: workerPass,
      displayName: "Field Worker",
      role: "field_worker",
    })
    .returning();

  const [building] = await db
    .insert(schema.buildings)
    .values({ tenantId: tenant.id, name: "Tower A" })
    .returning();

  const [zone] = await db
    .insert(schema.zones)
    .values({ tenantId: tenant.id, buildingId: building.id, name: "Zone 1" })
    .returning();

  await db.insert(schema.userZoneAssignments).values({ userId: worker.id, zoneId: zone.id });

  const m1Public = randomUUID();
  const m2Public = randomUUID();

  await db.insert(schema.meters).values([
    {
      tenantId: tenant.id,
      buildingId: building.id,
      zoneId: zone.id,
      publicId: m1Public,
      label: "Water 101",
      meterType: "water",
      unit: "KL",
    },
    {
      tenantId: tenant.id,
      buildingId: building.id,
      zoneId: zone.id,
      publicId: m2Public,
      label: "Electric 101",
      meterType: "electric",
      unit: "kWh",
    },
  ]);

  const now = new Date();
  const y = now.getUTCFullYear();
  const mo = now.getUTCMonth();
  const start = new Date(Date.UTC(y, mo, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(y, mo + 1, 0, 23, 59, 59, 999));

  const label = `${y}-${String(mo + 1).padStart(2, "0")}`;

  const [win] = await db
    .insert(schema.readingWindows)
    .values({
      tenantId: tenant.id,
      label,
      startsAt: start,
      endsAt: end,
    })
    .returning();

  console.log("Demo tenant:", tenant.id);
  console.log("Society admin: manager@demo.local / DemoPass123!");
  console.log("Field worker: worker@demo.local / DemoPass123!");
  console.log("Reading window id:", win.id);
  console.log("QR public IDs (encode in QR):", m1Public, m2Public);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
