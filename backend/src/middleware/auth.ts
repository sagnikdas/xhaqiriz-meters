import type { Context, Next } from "hono";
import { verifyAccessToken } from "../lib/jwt.js";

export type Authed = {
  userId: string;
  role: "super_admin" | "society_admin" | "field_worker" | "auditor";
  tenantId: string | null;
  email: string;
};

declare module "hono" {
  interface ContextVariableMap {
    authed: Authed;
  }
}

export async function authMiddleware(c: Context, next: Next) {
  const h = c.req.header("authorization");
  if (!h?.startsWith("Bearer ")) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const token = h.slice(7);
  try {
    const p = verifyAccessToken(token);
    c.set("authed", {
      userId: p.sub,
      role: p.role,
      tenantId: p.tenant_id,
      email: p.email,
    });
  } catch {
    return c.json({ error: "invalid_token" }, 401);
  }
  await next();
}

export function requireRole(...roles: Authed["role"][]) {
  return async (c: Context, next: Next) => {
    const a = c.get("authed");
    if (!roles.includes(a.role)) {
      return c.json({ error: "forbidden" }, 403);
    }
    await next();
  };
}

export function requireTenant(c: Context): string | Response {
  const a = c.get("authed");
  if (!a.tenantId) {
    return c.json({ error: "tenant_required" }, 400);
  }
  return a.tenantId;
}
