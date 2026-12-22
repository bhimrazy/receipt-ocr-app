import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { newsletterSecrets } from "./env";

// Fallback when no signing secret is set: a salt that lives only in this process.
const processSalt = randomUUID();

/**
 * A limiter key stored in `app_rate_limits` for one client IP: an HMAC of the IP and the UTC
 * day, so the table holds no address, and a leaked row can't be reversed or followed to another
 * day. Without a trusted IP every such client shares the `unknown` key.
 */
export function ipLimiterKey(prefix: string, ip: string | null): string {
  const secret = newsletterSecrets()[0] ?? processSalt;
  const day = new Date().toISOString().slice(0, 10);
  return `${prefix}:${createHmac("sha256", secret)
    .update(`${day}:${ip ?? "unknown"}`)
    .digest("hex")}`;
}
