import { createHmac } from "node:crypto";
import { Effect, Fiber, Layer, Option, TestClock, TestContext } from "effect";
import { describe, expect, it } from "vitest";
import {
  CONFIRM_TTL_SECONDS,
  confirmNewsletter,
  isNewsletterEmail,
  NewsletterGateway,
  newsletterTokenList,
  REQUEST_FLOOR_MS,
  requestNewsletterSubscription,
  signNewsletterToken,
  startNewsletterOptIn,
  unsubscribeNewsletter,
  verifyNewsletterToken,
  type GatewayOutcome,
} from "../src/newsletter";
import { Db } from "../src/services";

const secret = "test-secret-with-enough-length-0123456789";
let secrets: string[] = [secret];
const now = Date.UTC(2026, 10, 8);

describe("newsletter tokens", () => {
  it("round-trips the normalized address", () => {
    const token = signNewsletterToken(secret, "confirm", " Ada@Example.COM ", {
      now,
      ttlSeconds: 60,
    });
    expect(verifyNewsletterToken(secret, "confirm", token, now)).toEqual({
      ok: true,
      email: "ada@example.com",
      list: "product_updates",
    });
  });

  it("carries a list other than product updates, and refuses an unknown one", () => {
    const token = signNewsletterToken(secret, "unsubscribe", "a@b.co", { list: "on_device" });
    expect(verifyNewsletterToken(secret, "unsubscribe", token)).toMatchObject({
      ok: true,
      list: "on_device",
    });
    expect(newsletterTokenList(token)).toBe("on_device");
    // A product-updates token is the same bytes as one minted before lists existed.
    const plain = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(signNewsletterToken(secret, "unsubscribe", "a@b.co", { list: "product_updates" })).toBe(
      plain,
    );
    expect(newsletterTokenList(plain)).toBe("product_updates");
    expect(newsletterTokenList("junk")).toBe("product_updates");

    const body = Buffer.from(
      JSON.stringify({ p: "unsubscribe", e: "a@b.co", l: "other" }),
    ).toString("base64url");
    const mac = createHmac("sha256", createHmac("sha256", secret).update("newsletter:v1").digest())
      .update(body)
      .digest("base64url");
    expect(verifyNewsletterToken(secret, "unsubscribe", `${body}.${mac}`)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(newsletterTokenList(`${body}.${mac}`)).toBe("product_updates");
  });

  it("expires after the lifetime but never when none is set", () => {
    const short = signNewsletterToken(secret, "confirm", "a@b.co", { now, ttlSeconds: 60 });
    expect(verifyNewsletterToken(secret, "confirm", short, now + 61_000)).toEqual({
      ok: false,
      reason: "expired",
    });
    const forever = signNewsletterToken(secret, "unsubscribe", "a@b.co", { now });
    expect(
      verifyNewsletterToken(secret, "unsubscribe", forever, now + 10 * 365 * 86_400_000).ok,
    ).toBe(true);
  });

  it("rejects a token for the other purpose, another secret, tampering and junk", () => {
    const token = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(verifyNewsletterToken(secret, "confirm", token).ok).toBe(false);
    expect(
      verifyNewsletterToken("another-secret-another-secret-00000", "unsubscribe", token).ok,
    ).toBe(false);
    const [body, mac] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ p: "unsubscribe", e: "victim@b.co" })).toString(
      "base64url",
    );
    expect(verifyNewsletterToken(secret, "unsubscribe", `${forged}.${mac}`).ok).toBe(false);
    for (const junk of ["", "a", "a.b", `${body}.`, `${token}.x`, "x".repeat(2000)]) {
      expect(verifyNewsletterToken(secret, "unsubscribe", junk)).toEqual({
        ok: false,
        reason: "invalid",
      });
    }
  });
});

function setup(
  options: {
    allowed?: boolean;
    gateway?: GatewayOutcome;
    /** The opt-out lookup's answer when it isn't `gateway`'s. */
    lookup?: GatewayOutcome;
  } = {},
) {
  secrets = [secret];
  const optedOut = new Set<string>();
  const calls: Record<string, unknown[]> = { mail: [], subscribe: [], unsubscribe: [] };
  const gateway = Layer.succeed(NewsletterGateway, {
    get secrets() {
      return secrets;
    },
    appUrl: "https://app.example",
    enabled: () => true,
    sendConfirmation: (input) => {
      calls.mail!.push(input);
      return Effect.succeed(options.gateway ?? "ok");
    },
    checkOptOut: (email, list) =>
      Effect.succeed(
        optedOut.has(`${list}:${email}`)
          ? "opted_out"
          : (options.lookup ?? options.gateway ?? "ok"),
      ),
    subscribe: (email, list) => {
      if (optedOut.has(`${list}:${email}`)) return Effect.succeed("opted_out");
      calls.subscribe!.push(list === "product_updates" ? email : `${list}:${email}`);
      return Effect.succeed(options.gateway ?? "ok");
    },
    unsubscribe: (email, list) => {
      optedOut.add(`${list}:${email}`);
      calls.unsubscribe!.push(list === "product_updates" ? email : `${list}:${email}`);
      return Effect.succeed(options.gateway ?? "ok");
    },
  });
  const chain = {
    insert: () => chain,
    values: () => chain,
    onConflictDoUpdate: () => chain,
    returning: async () => [{ count: options.allowed === false ? 99 : 1, lastRequest: Date.now() }],
  };
  const db = Layer.succeed(Db, {
    client: chain as never,
    use: (query) => Effect.promise(() => query(chain as never)),
  });
  const provided = <A>(effect: Effect.Effect<A, unknown, NewsletterGateway | Db>) =>
    effect.pipe(Effect.provide(Layer.merge(gateway, db)));
  // On a test clock, so a signup request's minimum time costs the suite nothing.
  const run = <A>(effect: Effect.Effect<A, unknown, NewsletterGateway | Db>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.fork(provided(effect));
        yield* TestClock.adjust(REQUEST_FLOOR_MS);
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestContext.TestContext)),
    );
  /** Whether the request has answered just before the floor, and at it. */
  const answeredAround = (effect: Effect.Effect<unknown, unknown, NewsletterGateway | Db>) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.fork(provided(effect));
        const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)));
        const answered = settle.pipe(Effect.zipRight(Fiber.poll(fiber)), Effect.map(Option.isSome));
        yield* TestClock.adjust(REQUEST_FLOOR_MS - 1);
        const before = yield* answered;
        yield* TestClock.adjust(1);
        return [before, yield* answered];
      }).pipe(Effect.provide(TestContext.TestContext)),
    );
  return { calls, run, answeredAround, optedOut };
}

describe("newsletter token hardening", () => {
  it("accepts only a plain address", () => {
    expect(isNewsletterEmail("ada@example.com")).toBe(true);
    expect(isNewsletterEmail("a.b+tag@sub.example.co")).toBe(true);
    for (const bad of [
      "x<victim@t.com>",
      '"x"@t.com',
      "victim@t.com\u200b",
      "vi\u200bctim@t.com",
      "a b@t.com",
      "a@t.com,b@t.com",
      "a@t.com;b",
      "(c)a@t.com",
      "a@[1.2.3.4]",
      "é@t.com",
      "a@t.com\n",
      "a@t",
    ]) {
      expect(isNewsletterEmail(bad), bad).toBe(false);
    }
  });

  it("refuses an empty secret to sign or verify", () => {
    expect(() => signNewsletterToken("", "unsubscribe", "a@b.co")).toThrow();
    const token = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(verifyNewsletterToken("", "unsubscribe", token).ok).toBe(false);
    expect(verifyNewsletterToken([""], "unsubscribe", token).ok).toBe(false);
  });

  it("rejects a confirm token that has no expiry", () => {
    const forever = signNewsletterToken(secret, "confirm", "a@b.co");
    expect(verifyNewsletterToken(secret, "confirm", forever)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("rejects a confirm token that expires later than the confirm lifetime allows", () => {
    const token = (ttlSeconds: number) =>
      signNewsletterToken(secret, "confirm", "a@b.co", { now, ttlSeconds });
    expect(verifyNewsletterToken(secret, "confirm", token(CONFIRM_TTL_SECONDS), now).ok).toBe(true);
    for (const late of [CONFIRM_TTL_SECONDS + 60, 10 * 365 * 86_400]) {
      expect(verifyNewsletterToken(secret, "confirm", token(late), now)).toEqual({
        ok: false,
        reason: "invalid",
      });
    }
  });

  it("verifies a confirm link with the current secret only", async () => {
    const { calls, run } = setup();
    const inFlight = signNewsletterToken(secret, "confirm", "a@b.co", { ttlSeconds: 60 });
    secrets = ["new-secret-new-secret-new-secret-00", secret];
    expect(await run(confirmNewsletter(inFlight))).toBe("invalid");
    const fresh = signNewsletterToken(secrets[0]!, "confirm", "a@b.co", { ttlSeconds: 60 });
    expect(await run(confirmNewsletter(fresh))).toBe("done");
    expect(calls.subscribe).toEqual(["a@b.co"]);
  });

  it("keeps old unsubscribe links working after the secret rotates, and signs new ones with the new secret", () => {
    const old = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    const rotated = ["new-secret-new-secret-new-secret-00", secret];
    expect(verifyNewsletterToken(rotated, "unsubscribe", old).ok).toBe(true);
    const fresh = signNewsletterToken(rotated[0]!, "unsubscribe", "a@b.co");
    expect(verifyNewsletterToken(rotated, "unsubscribe", fresh).ok).toBe(true);
    expect(verifyNewsletterToken(secret, "unsubscribe", fresh).ok).toBe(false);
  });

  it("sends nothing for a lookalike address or without a secret", async () => {
    const a = setup();
    expect(await a.run(requestNewsletterSubscription("x<victim@t.com>"))).toBe("invalid");
    expect(a.calls.mail).toHaveLength(0);
    const b = setup();
    secrets = [];
    expect(await b.run(requestNewsletterSubscription("a@b.co"))).toBe("not_configured");
    expect(b.calls.mail).toHaveLength(0);
    const leave = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(await b.run(unsubscribeNewsletter(leave))).toBe("invalid");
  });
});

describe("newsletter service", () => {
  it("mails a confirm link and an unsubscribe link, and adds nobody yet", async () => {
    const { calls, run } = setup();
    expect(await run(requestNewsletterSubscription("Ada@Example.com"))).toBe("sent");
    expect(calls.subscribe).toHaveLength(0);
    const mail = calls.mail![0] as { to: string; confirmUrl: string; unsubscribeUrl: string };
    expect(mail.to).toBe("ada@example.com");
    const confirmToken = new URL(mail.confirmUrl).searchParams.get("t")!;
    const leaveToken = new URL(mail.unsubscribeUrl).searchParams.get("t")!;
    expect(verifyNewsletterToken(secret, "confirm", confirmToken).ok).toBe(true);
    expect(verifyNewsletterToken(secret, "unsubscribe", leaveToken).ok).toBe(true);
  });

  it("keeps a list from the request through confirm and unsubscribe", async () => {
    const { calls, run } = setup();
    expect(await run(requestNewsletterSubscription("a@b.co", "on_device"))).toBe("sent");
    const mail = calls.mail![0] as { list: string; confirmUrl: string; unsubscribeUrl: string };
    expect(mail.list).toBe("on_device");
    const confirm = new URL(mail.confirmUrl).searchParams.get("t")!;
    const leave = new URL(mail.unsubscribeUrl).searchParams.get("t")!;
    expect(await run(confirmNewsletter(confirm))).toBe("done");
    expect(await run(unsubscribeNewsletter(leave))).toBe("done");
    expect(calls.subscribe).toEqual(["on_device:a@b.co"]);
    expect(calls.unsubscribe).toEqual(["on_device:a@b.co"]);
  });

  it("mails and subscribes nobody at an address that unsubscribed from a confirmation mail", async () => {
    const { calls, run } = setup();
    await run(requestNewsletterSubscription("a@b.co"));
    const mail = calls.mail![0] as { confirmUrl: string; unsubscribeUrl: string };
    const token = (link: string) => new URL(link).searchParams.get("t")!;
    expect(await run(unsubscribeNewsletter(token(mail.unsubscribeUrl)))).toBe("done");

    expect(await run(requestNewsletterSubscription(" A@B.co"))).toBe("opted_out");
    expect(calls.mail).toHaveLength(1);
    expect(await run(confirmNewsletter(token(mail.confirmUrl)))).toBe("opted_out");
    expect(calls.subscribe).toHaveLength(0);
    // Another address is unaffected.
    expect(await run(requestNewsletterSubscription("c@b.co"))).toBe("sent");
  });

  it("sends nothing while the opt-out can't be checked", async () => {
    const { calls, run } = setup({ lookup: "failed" });
    expect(await run(requestNewsletterSubscription("a@b.co"))).toBe("failed");
    expect(calls.mail).toHaveLength(0);
  });

  it("answers after the same time whether or not it mailed", async () => {
    const plain = setup();
    const over = setup({ allowed: false });
    const out = setup();
    out.optedOut.add("product_updates:a@b.co");
    for (const { answeredAround } of [plain, over, out]) {
      expect(await answeredAround(requestNewsletterSubscription("a@b.co"))).toEqual([false, true]);
    }
    expect([plain, over, out].map(({ calls }) => calls.mail!.length)).toEqual([1, 0, 0]);
  });

  it("doesn't hold up a caller that isn't the public form", async () => {
    const { calls, answeredAround } = setup();
    expect(await answeredAround(startNewsletterOptIn("a@b.co"))).toEqual([true, true]);
    expect(calls.mail).toHaveLength(1);
  });

  it("sends nothing once the address is over its hourly cap", async () => {
    const { calls, run } = setup({ allowed: false });
    expect(await run(requestNewsletterSubscription("a@b.co"))).toBe("rate_limited");
    expect(calls.mail).toHaveLength(0);
  });

  it("reports a gateway failure without throwing", async () => {
    const { run } = setup({ gateway: "failed" });
    expect(await run(requestNewsletterSubscription("a@b.co"))).toBe("failed");
  });

  it("adds the contact only for a valid confirm token", async () => {
    const { calls, run } = setup();
    const good = signNewsletterToken(secret, "confirm", "a@b.co", { ttlSeconds: 60 });
    expect(await run(confirmNewsletter(good))).toBe("done");
    expect(calls.subscribe).toEqual(["a@b.co"]);
    expect(await run(confirmNewsletter("nope"))).toBe("invalid");
    const stale = signNewsletterToken(secret, "confirm", "a@b.co", { now: 0, ttlSeconds: 1 });
    expect(await run(confirmNewsletter(stale))).toBe("expired");
    expect(calls.subscribe).toHaveLength(1);
  });

  it("unsubscribes with an unsubscribe token only", async () => {
    const { calls, run } = setup();
    const leave = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(await run(unsubscribeNewsletter(leave))).toBe("done");
    expect(calls.unsubscribe).toEqual(["a@b.co"]);
    const confirm = signNewsletterToken(secret, "confirm", "a@b.co", { ttlSeconds: 60 });
    expect(await run(unsubscribeNewsletter(confirm))).toBe("invalid");
  });

  it("says unavailable when the list cannot be reached", async () => {
    const { run } = setup({ gateway: "not_configured" });
    const leave = signNewsletterToken(secret, "unsubscribe", "a@b.co");
    expect(await run(unsubscribeNewsletter(leave))).toBe("unavailable");
  });
});
