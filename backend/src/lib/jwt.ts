import jwt from "jsonwebtoken";
import { z } from "zod";

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) {
    throw new Error("JWT_SECRET must be set (min 16 chars)");
  }
  return s;
};

/** API session */
export function signAccessToken(payload: {
  sub: string;
  role: string;
  tenantId: string | null;
  email: string;
}): string {
  return jwt.sign(
    {
      sub: payload.sub,
      role: payload.role,
      tenant_id: payload.tenantId,
      email: payload.email,
    },
    secret(),
    { expiresIn: "7d" }
  );
}

export const accessPayloadSchema = z.object({
  sub: z.string().uuid(),
  role: z.enum(["super_admin", "society_admin", "field_worker", "auditor"]),
  tenant_id: z.string().uuid().nullable(),
  email: z.string().email(),
  iat: z.number().optional(),
  exp: z.number().optional(),
});

export function verifyAccessToken(token: string): z.infer<typeof accessPayloadSchema> {
  const decoded = jwt.verify(token, secret());
  return accessPayloadSchema.parse(decoded);
}

const captureTicketSchema = z.object({
  typ: z.literal("capture"),
  sub: z.string().uuid(),
  tenant_id: z.string().uuid(),
  meter_id: z.string().uuid(),
  reading_window_id: z.string().uuid(),
  jti: z.string().uuid(),
  zone_id: z.string().uuid(),
});

export type CaptureTicketPayload = z.infer<typeof captureTicketSchema>;

export function signCaptureTicket(payload: CaptureTicketPayload, expiresInSec = 86400): string {
  return jwt.sign({ ...payload, typ: "capture" }, secret(), {
    expiresIn: expiresInSec,
    jwtid: payload.jti,
  });
}

export function verifyCaptureTicket(token: string): CaptureTicketPayload {
  const decoded = jwt.verify(token, secret());
  return captureTicketSchema.parse(decoded);
}
