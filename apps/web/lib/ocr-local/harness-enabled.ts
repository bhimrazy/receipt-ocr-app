/**
 * The on-device OCR harness runs in development, and on a Vercel preview build that sets
 * `OCR_LOCAL_HARNESS=1` so phones can be measured over HTTPS. Never in production.
 */
export function harnessEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== "production") return true;
  return env.OCR_LOCAL_HARNESS === "1" && env.VERCEL_ENV === "preview";
}
