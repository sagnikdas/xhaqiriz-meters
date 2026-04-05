import "dotenv/config";
import { eq } from "drizzle-orm";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { hashPassword } from "./lib/password.js";

async function main() {
  const email = process.env.SEED_SUPER_EMAIL ?? "admin@example.com";
  const password = process.env.SEED_SUPER_PASSWORD ?? "change-me-please-1";
  const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (existing.length) {
    console.log("Seed skipped: user exists", email);
    return;
  }
  const ph = await hashPassword(password);
  await db.insert(schema.users).values({
    tenantId: null,
    email,
    passwordHash: ph,
    displayName: "Super Admin",
    role: "super_admin",
  });
  console.log("Seeded super_admin:", email);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
