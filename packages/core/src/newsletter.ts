import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Context, Effect, Layer } from "effect";
import type { Db } from "./services";
import { annotateEvent } from "./telemetry/current";
import { errorFields } from "./telemetry/redact";
import { hitRateLimit } from "./workspace";

/**
 * Product-updates signup with double opt-in and no table of our own. A signed, expiring token in
 * the confirmation mail carries the address; it is stored nowhere until a link in it is used, and
 * then only in the Resend contact list. Unsubscribe links carry a signed token with no expiry, so
 * old mail keeps working.
 */

export const CONFIRM_TTL_SECONDS = 48 * 60 * 60;
/** Confirmation mails one address may be sent per hour, however many IPs ask. */
export const CONFIRM_MAILS_PER_HOUR = 2;
/**
 * A public signup request takes at least this long: longer than an opt-out lookup and a send usually
 * take, so the response time doesn't show whether a mail went out.
 */
export const REQUEST_FLOOR_MS = 1_500;

export type GatewayOutcome = "ok" | "not_configured" | "failed";

/**
 * Each list is its own Resend segment and confirm mail. `on_device` is the pricing question's
 * "Email me if you build it"; nothing ties its contacts to an answer.
 */
export const NEWSLETTER_LISTS = ["product_updates", "on_device"] as const;
export type NewsletterList = (typeof NEWSLETTER_LISTS)[number];

const isNewsletterList = (value: unknown): value is NewsletterList =>
  (NEWSLETTER_LISTS as readonly unknown[]).includes(value);

/**
 * What the web app provides: the signing secret, the app origin, the confirmation mail and the
 * Resend contact list. `email` is personal data: never log it.
 */
export class NewsletterGateway extends Context.Service<
  NewsletterGateway,
  {
    /**
     * Signing secrets, current first: new tokens use the first, and only it verifies a confirm
     * link; any of them verifies an unsubscribe link, which must outlive a rotation.
     */
    readonly secrets: readonly string[];
    readonly appUrl: string;
    /** Whether the list is switched on. While it is off no confirmation goes out. */
    readonly enabled: (list: NewsletterList) => boolean;
    readonly sendConfirmation: (input: {
      list: NewsletterList;
      to: string;
      confirmUrl: string;
      unsubscribeUrl: string;
      expiresInSeconds: number;
      /** From a retried job: a repeat with the same content isn't mailed twice. */
      idempotencyKey?: string;
    }) => Effect.Effect<GatewayOutcome | "conflict">;
    /** `ok` when the address may be mailed a confirmation. */
    readonly checkOptOut: (
      email: string,
      list: NewsletterList,
    ) => Effect.Effect<GatewayOutcome | "opted_out">;
    /** Adds the contact to the list, unless the address opted out. */
    readonly subscribe: (
      email: string,
      list: NewsletterList,
    ) => Effect.Effect<GatewayOutcome | "opted_out">;
    /** Records the opt-out, also for an address that never joined. */
    readonly unsubscribe: (email: string, list: NewsletterList) => Effect.Effect<GatewayOutcome>;
  }
>()("@receipt-ocr/core/NewsletterGateway") {
  static readonly Disabled = Layer.succeed(NewsletterGateway, {
    secrets: [],
    appUrl: "",
    enabled: () => false,
    sendConfirmation: () => Effect.succeed("not_configured" as const),
    checkOptOut: () => Effect.succeed("not_configured" as const),
    subscribe: () => Effect.succeed("not_configured" as const),
    unsubscribe: () => Effect.succeed("not_configured" as const),
  });
}

type Purpose = "confirm" | "unsubscribe";

const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64url");

const sign = (secret: string, body: string) =>
  createHmac("sha256", createHmac("sha256", secret).update("newsletter:v1").digest())
    .update(body)
    .digest();

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * `<base64url payload>.<base64url HMAC>`; `ttlSeconds` omitted means the token never expires.
 * Throws on an empty secret: an unconfigured deployment must not mint forgeable tokens.
 * Product-updates tokens carry no list, so links mailed before lists existed still verify.
 */
export function signNewsletterToken(
  secret: string,
  purpose: Purpose,
  email: string,
  options: { now?: number; ttlSeconds?: number; list?: NewsletterList } = {},
): string {
  if (!secret) throw new Error("A newsletter token needs a signing secret");
  const now = options.now ?? Date.now();
  const payload = {
    p: purpose,
    e: normalizeEmail(email),
    ...(options.ttlSeconds ? { x: Math.floor(now / 1000) + options.ttlSeconds } : {}),
    ...(options.list && options.list !== "product_updates" ? { l: options.list } : {}),
  };
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(sign(secret, body))}`;
}

export type VerifiedToken =
  { ok: true; email: string; list: NewsletterList } | { ok: false; reason: "invalid" | "expired" };

/**
 * Checks signature, purpose and expiry. A token for one purpose never works for the other.
 * `secrets` is current first; a confirm token must be signed with the current one.
 */
export function verifyNewsletterToken(
  secrets: string | readonly string[],
  purpose: Purpose,
  token: string,
  now = Date.now(),
): VerifiedToken {
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined || token.length > 1024) {
    return { ok: false, reason: "invalid" };
  }
  const given = Buffer.from(mac, "base64url");
  const configured = [secrets].flat();
  const accepted = purpose === "confirm" ? configured.slice(0, 1) : configured;
  const signed = accepted.some((secret) => {
    if (!secret) return false;
    const expected = sign(secret, body);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!signed) return { ok: false, reason: "invalid" };
  try {
    const payload = decodePayload(body);
    const list = payload.l ?? "product_updates";
    if (payload.p !== purpose || typeof payload.e !== "string" || !payload.e) {
      return { ok: false, reason: "invalid" };
    }
    if (!isNewsletterList(list)) return { ok: false, reason: "invalid" };
    // Every confirm token we mint expires within CONFIRM_TTL_SECONDS.
    if (
      purpose === "confirm" &&
      (typeof payload.x !== "number" || payload.x * 1000 > now + CONFIRM_TTL_SECONDS * 1000)
    ) {
      return { ok: false, reason: "invalid" };
    }
    if (typeof payload.x === "number" && payload.x * 1000 < now) {
      return { ok: false, reason: "expired" };
    }
    return { ok: true, email: payload.e, list };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

const decodePayload = (body: string) =>
  JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
    p?: unknown;
    e?: unknown;
    x?: unknown;
    l?: unknown;
  };

/**
 * The list a token names, read without checking its signature: only for choosing page copy
 * before the button is pressed. Anything unreadable reads as product updates.
 */
export function newsletterTokenList(token: string): NewsletterList {
  try {
    const list = decodePayload(token.split(".")[0] ?? "").l ?? "product_updates";
    return isNewsletterList(list) ? list : "product_updates";
  } catch {
    return "product_updates";
  }
}

// Plain addr-spec only: ASCII, no display-name syntax (`x<a@b.co>`), no quotes, comments or
// zero-width and other invisible characters, so one mailbox has one string and one cap.
const ADDR_SPEC =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
export const isNewsletterEmail = (email: string) => email.length <= 254 && ADDR_SPEC.test(email);

export type RequestOutcome =
  | "sent"
  | "opted_out"
  | "rate_limited"
  | "not_configured"
  | "failed"
  | "invalid"
  /** The idempotency key was used for a mail with other content. */
  | "conflict";

/** What a job passes so its attempts make one mail. */
export type OptInAttempt = {
  /** Run only once the mail is about to go out. `madeAt` (epoch ms) starts the link's lifetime. */
  mail: Effect.Effect<{ madeAt: number; idempotencyKey: string }, unknown, Db>;
  /** Whether this attempt counts against the address's hourly cap. */
  capped: boolean;
};

/**
 * Mails a confirmation link to the address, unless it opted out or the opt-out can't be checked.
 * For a caller that already knows whose address it is, such as account sign-up; the public form
 * uses `requestNewsletterSubscription`.
 */
export const startNewsletterOptIn = (
  rawEmail: string,
  list: NewsletterList = "product_updates",
  attempt?: OptInAttempt,
) =>
  Effect.gen(function* () {
    const gateway = yield* NewsletterGateway;
    const email = normalizeEmail(rawEmail);
    if (!isNewsletterEmail(email)) return "invalid" as const satisfies RequestOutcome;
    const current = gateway.secrets[0];
    if (!current || !gateway.enabled(list)) {
      return "not_configured" as const satisfies RequestOutcome;
    }
    if (attempt?.capped !== false) {
      const digest = createHash("sha256").update(email).digest("hex");
      const limit = yield* hitRateLimit(
        `newsletter:to:${digest}`,
        60 * 60_000,
        CONFIRM_MAILS_PER_HOUR,
      );
      if (!limit.allowed) return "rate_limited" as const satisfies RequestOutcome;
    }
    const standing = yield* gateway.checkOptOut(email, list);
    // `not_configured` here means no mail provider: go on, `sendConfirmation` logs the link in
    // development.
    if (standing === "opted_out" || standing === "failed") {
      return standing satisfies RequestOutcome;
    }
    const mail = attempt ? yield* attempt.mail : undefined;
    const confirm = signNewsletterToken(current, "confirm", email, {
      now: mail?.madeAt,
      ttlSeconds: CONFIRM_TTL_SECONDS,
      list,
    });
    const leave = signNewsletterToken(current, "unsubscribe", email, { list });
    const outcome = yield* gateway.sendConfirmation({
      list,
      to: email,
      confirmUrl: `${gateway.appUrl}/newsletter/confirm?t=${confirm}`,
      unsubscribeUrl: `${gateway.appUrl}/newsletter/unsubscribe?t=${leave}`,
      expiresInSeconds: CONFIRM_TTL_SECONDS,
      ...(mail ? { idempotencyKey: mail.idempotencyKey } : {}),
    });
    return (outcome === "ok" ? "sent" : outcome) satisfies RequestOutcome;
  }).pipe(
    Effect.tapError((error) => annotateEvent({ error: errorFields(error) })),
    Effect.catch(() => Effect.succeed("failed" as const)),
  );

/**
 * `startNewsletterOptIn` for the public form, where anyone can enter any address. Callers answer
 * the visitor identically whatever this returns, and it takes `REQUEST_FLOOR_MS` either way, so
 * every address looks the same from outside.
 */
export const requestNewsletterSubscription = (email: string, list?: NewsletterList) =>
  startNewsletterOptIn(email, list).pipe(
    Effect.zip(Effect.sleep(REQUEST_FLOOR_MS), { concurrent: true }),
    Effect.map(([outcome]) => outcome),
  );

export type TokenOutcome = "done" | "invalid" | "expired" | "opted_out" | "unavailable";

/** Adds the contact to the list once the emailed link is used, unless the address opted out since. */
export const confirmNewsletter = (token: string) =>
  Effect.gen(function* () {
    const gateway = yield* NewsletterGateway;
    const verified = verifyNewsletterToken(gateway.secrets, "confirm", token);
    if (!verified.ok) return verified.reason satisfies TokenOutcome;
    const outcome = yield* gateway.subscribe(verified.email, verified.list);
    if (outcome === "opted_out") return outcome satisfies TokenOutcome;
    return (outcome === "ok" ? "done" : "unavailable") satisfies TokenOutcome;
  });

/** Opts the address out of the list. Safe to repeat. */
export const unsubscribeNewsletter = (token: string) =>
  Effect.gen(function* () {
    const gateway = yield* NewsletterGateway;
    const verified = verifyNewsletterToken(gateway.secrets, "unsubscribe", token);
    if (!verified.ok) return verified.reason satisfies TokenOutcome;
    const outcome = yield* gateway.unsubscribe(verified.email, verified.list);
    return (outcome === "ok" ? "done" : "unavailable") satisfies TokenOutcome;
  });
