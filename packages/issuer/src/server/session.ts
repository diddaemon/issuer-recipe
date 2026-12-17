import { createHmac, timingSafeEqual } from "node:crypto";

/** Signed, expiring cookie values. */
export function seal(secret: string, payload: Record<string, unknown>, ttlMs: number, now: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + ttlMs })).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function unseal(secret: string, value: string | undefined, now: number): Record<string, unknown> | null {
  if (!value) return null;
  const [body, mac, extra] = value.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as Record<string, unknown>;
    return typeof payload.exp === "number" && payload.exp > now ? payload : null;
  } catch {
    return null;
  }
}

/** Constant-time passcode comparison. */
export function passcodeMatches(expected: string, given: string): boolean {
  const a = createHmac("sha256", "passcode").update(expected).digest();
  const b = createHmac("sha256", "passcode").update(given).digest();
  return timingSafeEqual(a, b);
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0) out[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return out;
}

/** Failed attempts per key: `limit` in `windowMs`, then refused until the window passes. */
export function createLimiter(limit: number, windowMs: number, now: () => number) {
  const failures = new Map<string, number[]>();
  const recent = (key: string) => (failures.get(key) ?? []).filter((at) => now() - at < windowMs);
  return {
    blocked: (key: string) => recent(key).length >= limit,
    fail(key: string) {
      if (failures.size > 10_000) failures.clear();
      failures.set(key, [...recent(key), now()]);
    },
  };
}

/** m***@example.test */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}
