/**
 * A visitor's approximate location from the host's geolocation headers, for
 * product analytics. Never the IP address itself.
 *
 * Only on Vercel: the platform sets these headers from the client IP and
 * replaces any the client sent. Behind another proxy a client could forge
 * them, so off Vercel there is no location.
 */
export type RequestLocation = {
  country: string;
  region?: string;
  city?: string;
};

const COUNTRY = /^[A-Z]{2}$/;
const REGION = /^[A-Z0-9]{1,3}$/;
// Letters (any script), marks, spaces and a little punctuation; nothing else.
const CITY = /^[\p{L}\p{M}][\p{L}\p{M} .'’()-]{0,79}$/u;

/** Vercel sends the city percent-encoded. */
function decodeCity(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    const city = decodeURIComponent(raw).trim();
    return CITY.test(city) ? city : undefined;
  } catch {
    return undefined;
  }
}

export function requestLocation(
  headers: Headers,
  env: Record<string, string | undefined> = process.env,
): RequestLocation | null {
  if (env.VERCEL !== "1") return null;
  const country = headers.get("x-vercel-ip-country")?.trim().toUpperCase();
  if (!country || !COUNTRY.test(country)) return null;
  const region = headers.get("x-vercel-ip-country-region")?.trim().toUpperCase();
  const city = decodeCity(headers.get("x-vercel-ip-city"));
  return {
    country,
    ...(region && REGION.test(region) ? { region } : {}),
    ...(city ? { city } : {}),
  };
}
