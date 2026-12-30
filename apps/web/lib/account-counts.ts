import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { hitRateLimit } from "@receipt-ocr/core";
import type { GenericEndpointContext } from "better-auth";
import { isAPIError } from "better-auth/api";
import { parseCookies } from "better-auth/cookies";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { Effect } from "effect";
import { clientIp } from "./http";
import { ipLimiterKey } from "./ip-limiter-key";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";
import type { SealKey } from "./signup-proof";
import { productEventsOn } from "./telemetry/analytics";

/**
 * How many accounts a browser has and how many sign-ups its network made today, sent with
 * `signed_up`. Only a measurement: nothing here refuses or fails a request.
 *
 * The browser's accounts are in a sealed httpOnly cookie, as short hashes of the user ids keyed
 * with a salt of the cookie's own. After a rotation of the auth secret the cookie opens only while
 * the old secret is still listed; without it the count starts again. Signing out and deleting an
 * account leave it as it is.
 */
export const DEVICE_ACCOUNTS_COOKIE = "__Host-device-accounts";
const PURPOSE = "device-accounts";
const DEVICE_ACCOUNTS_SECONDS = 400 * 24 * 60 * 60;
/** The oldest is dropped past this, so a count of 10 means 10 or more. */
export const MAX_DEVICE_ACCOUNTS = 10;
const HASH_LENGTH = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeviceAccounts {
  salt: string;
  hashes: string[];
}

/** The accounts in this browser's cookie; none for a missing, expired or tampered one. */
export async function openDeviceAccounts(
  cookieHeader: string | null | undefined,
  key: SealKey,
  now = Date.now(),
): Promise<DeviceAccounts> {
  const none = { salt: randomBytes(12).toString("base64url"), hashes: [] };
  const sealed = cookieHeader ? parseCookies(cookieHeader).get(DEVICE_ACCOUNTS_COOKIE) : undefined;
  if (!sealed) return none;
  try {
    const { purpose, salt, hashes, exp } = JSON.parse(
      await symmetricDecrypt({ key, data: sealed }),
    ) as Record<string, unknown>;
    if (purpose !== PURPOSE || typeof exp !== "number" || exp <= now) return none;
    if (typeof salt !== "string" || typeof hashes !== "string") return none;
    return { salt, hashes: hashes.match(/[\w-]{12}/g) ?? [] };
  } catch {
    return none;
  }
}

export function addDeviceAccount(device: DeviceAccounts, userId: string): DeviceAccounts {
  const hash = createHmac("sha256", device.salt)
    .update(userId)
    .digest("base64url")
    .slice(0, HASH_LENGTH);
  const others = device.hashes.filter((other) => other !== hash);
  return { ...device, hashes: [...others, hash].slice(-MAX_DEVICE_ACCOUNTS) };
}

/** Padded, so the cookie is the same size however many accounts it holds. */
export function sealDeviceAccounts(device: DeviceAccounts, key: SealKey, now = Date.now()) {
  return symmetricEncrypt({
    key,
    data: JSON.stringify({
      purpose: PURPOSE,
      salt: device.salt,
      hashes: device.hashes.join("").padEnd(MAX_DEVICE_ACCOUNTS * HASH_LENGTH, "."),
      exp: now + DEVICE_ACCOUNTS_SECONDS * 1000,
    }),
  });
}

/** The user a request created, for the after hook: an email sign-up may have no session to read. */
const createdBy = new WeakMap<object, string>();

function countFailed(kind: "device" | "network", error: unknown) {
  logger.error({
    event: "auth.account_count_failed",
    unit: "log",
    kind,
    error: errorFields(error),
  });
}

/** For `user.create.after`: the counts for `signed_up`, each left out when it can't be known. */
export async function countSignUp(
  userId: string,
  ctx: GenericEndpointContext | null | undefined,
): Promise<{ device_accounts?: number; network_sign_ups_today?: number }> {
  if (ctx) createdBy.set(ctx.context, userId);
  const headers = ctx?.headers ?? ctx?.request?.headers;
  if (!ctx || !headers || !productEventsOn()) return {};

  const device = async () => {
    const known = await openDeviceAccounts(headers.get("cookie"), ctx.context.secretConfig);
    return addDeviceAccount(known, userId).hashes.length;
  };
  const network = async () => {
    const ip = clientIp({ headers });
    if (!ip) return undefined;
    // The key changes at midnight UTC, so this counts one UTC day.
    const hit = hitRateLimit(ipLimiterKey("sign-up-count", ip), DAY_MS, Infinity);
    return (await runtime.runPromise(hit.pipe(Effect.timeout("300 millis")))).count;
  };
  const [device_accounts, network_sign_ups_today] = await Promise.all([
    device().catch((error) => countFailed("device", error)),
    network().catch((error) => countFailed("network", error)),
  ]);
  return {
    ...(device_accounts ? { device_accounts } : {}),
    ...(network_sign_ups_today ? { network_sign_ups_today } : {}),
  };
}

type AfterHookContext = GenericEndpointContext & {
  path: string;
  context: GenericEndpointContext["context"] & { returned?: unknown };
};

/**
 * In `hooks.after`: whether this request is a sign-up that went through. True for an email sign-up
 * whose address already had an account too: the answer must not tell the two apart.
 */
export const signedUpHere = (ctx: AfterHookContext) =>
  createdBy.has(ctx.context) ||
  (ctx.path === "/sign-up/email" && !isAPIError(ctx.context.returned));

/**
 * For `hooks.after`: adds the account a request created or gave a session to (a sign-up, a
 * sign-in, a confirmation link, a session renewal whose response can set a cookie) to the
 * browser's cookie. An admin's impersonation session adds nothing. An email sign-up always sets
 * the cookie, unchanged when the address already had an account, so its response has the same
 * headers either way.
 */
export async function rememberDeviceAccount(ctx: AfterHookContext): Promise<void> {
  try {
    const current = ctx.context.newSession;
    if (!ctx.headers || !productEventsOn() || current?.session.impersonatedBy) return;
    // The two-factor plugin's hook runs after this one and may take this session back until the
    // code is checked. `/two-factor/verify-*` records the account.
    if (ctx.path === "/sign-in/email" && current?.user.twoFactorEnabled) return;
    const userId = createdBy.get(ctx.context) ?? current?.user.id;
    if (!userId && !signedUpHere(ctx)) return;
    const key = ctx.context.secretConfig;
    const known = await openDeviceAccounts(ctx.headers.get("cookie"), key);
    const device = userId ? addDeviceAccount(known, userId) : known;
    ctx.setCookie(DEVICE_ACCOUNTS_COOKIE, await sealDeviceAccounts(device, key), {
      httpOnly: true,
      secure: true,
      // Lax: the return from Google or GitHub is a top-level navigation from their site.
      sameSite: "lax",
      path: "/",
      maxAge: DEVICE_ACCOUNTS_SECONDS,
    });
  } catch (error) {
    countFailed("device", error);
  }
}
