import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = () => process.env.UPLOAD_DIR ?? path.join(process.cwd(), "data", "uploads");

export async function saveImage(
  tenantId: string,
  readingId: string,
  buffer: Buffer,
  ext = "jpg"
): Promise<string> {
  const dir = path.join(root(), tenantId);
  await mkdir(dir, { recursive: true });
  const key = `${tenantId}/${readingId}.${ext}`;
  const full = path.join(root(), key);
  await writeFile(full, buffer);
  return key;
}
