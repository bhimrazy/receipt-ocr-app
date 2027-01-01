import { gunzipSync } from "node:zlib";
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { LINKED_VISITS_COOKIE } from "../lib/consent/config";
import { entryCovers, storageEntries } from "../lib/consent/cookies";
import { SENT_PROPERTIES, SENT_VITAL_PROPERTIES } from "../lib/consent/visitor-events";
import {
  PASSWORD,
  seedReceipts,
  signOut,
  signUpWithForm,
  uniqueEmail,
  waitForAuthForm,
  waitForHydrated,
} from "./helpers";

// Needs a build with a made-up POSTHOG_KEY and this POSTHOG_HOST, which doesn't exist (CI's e2e job
// and scripts/test.sh). Every request to it is answered here.
const HOST = "https://posthog.invalid";
const configured = Boolean(process.env.E2E_VISITOR_ANALYTICS);
test.skip(!configured && !process.env.CI, "E2E_VISITOR_ANALYTICS=1 with a PostHog build only");
// No saved choice: a first visit.
test.use({ storageState: { cookies: [], origins: [] } });

type Sent = { event: string; properties: Record<string, unknown> };

function decode(request: Request): Sent[] {
  const raw = request.postDataBuffer();
  if (!raw) return [];
  const gzipped = raw[0] === 0x1f && raw[1] === 0x8b;
  const body = JSON.parse((gzipped ? gunzipSync(raw) : raw).toString("utf8")) as unknown;
  if (Array.isArray(body)) return body as Sent[];
  const { batch } = body as { batch?: Sent[] };
  return batch ?? [body as Sent];
}

/** Names outside the lists in visitor-events.ts, which is what the policy pages rest on. */
const unlisted = ({ properties }: Sent) =>
  Object.entries(properties).flatMap(([key, value]) => [
    ...(SENT_PROPERTIES.has(key) ? [] : [key]),
    ...(value && typeof value === "object"
      ? Object.keys(value).filter((name) => !SENT_VITAL_PROPERTIES.has(name))
      : []),
  ]);

/**
 * Collects what the browser sends PostHog. The library drops events from automated browsers, so
 * the page is made to look like an ordinary one; without this every "sends nothing" test passes
 * for the wrong reason. Also records each write to browser storage and cookies as it happens.
 */
async function collect(page: Page) {
  const sent: Sent[] = [];
  const requests: string[] = [];
  await page.route(`${HOST}/**`, async (route) => {
    requests.push(route.request().url());
    // The site's address only: a path can hold a token or a receipt's id.
    expect.soft(route.request().headers().referer).toMatch(/^https?:\/\/[^/]+\/$/);
    const events = decode(route.request());
    sent.push(...events);
    expect.soft(events.flatMap(unlisted)).toEqual([]);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: '{"status":"Ok"}',
    });
  });
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => undefined });
  });
  const named = (name: string) => sent.filter((e) => e.event === name);
  return {
    sent,
    requests,
    named,
    paths: () => named("$pageview").map((e) => e.properties.$pathname),
    /** The first page view shows that the library has loaded. */
    started: () => expect.poll(() => named("$pageview").length, { timeout: 20_000 }).toBe(1),
  };
}

/** What the browser fires on the way out; a real exit's last request can't be intercepted. */
const leave = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pagehide")));

/** Events leave as they happen, so this is ample for one that shouldn't have been sent. */
const settle = (page: Page) => page.waitForTimeout(1500);

const card = (page: Page) => page.getByRole("region", { name: "Cookie notice" });

/** What PostHog has kept in this browser, by name; its cookie with its value and expiry. */
async function kept(page: Page) {
  const cookies = (await page.context().cookies()).filter((c) => c.name.startsWith("ph_"));
  const keys = await page.evaluate(() =>
    [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /^ph_/.test(k)),
  );
  return { cookies, keys };
}
const nothingKept = { cookies: [], keys: [] };
const VISITOR_COOKIE = /^ph_.*_posthog$/;
const visitorCookie = async (page: Page) =>
  (await kept(page)).cookies.find((c) => VISITOR_COOKIE.test(c.name));

/** Everything PostHog keeps in the browser is in our registry. */
async function expectListed(page: Page) {
  const { cookies, keys } = await kept(page);
  expect(cookies.length).toBeGreaterThan(0);
  for (const name of [...cookies.map((c) => c.name), ...keys]) {
    expect(
      storageEntries.some((entry) => entryCovers(entry, name)),
      name,
    ).toBe(true);
  }
}

/** A consent cookie saved `daysAgo`, as the app would have written it. */
async function savedChoice(page: Page, daysAgo: number, params: string) {
  const at = Math.floor(Date.now() / 1000 - daysAgo * 86_400);
  await page.context().addCookies([
    {
      name: "consent",
      value: encodeURIComponent(`ts=${at}&${params}`),
      url: test.info().project.use.baseURL!,
    },
  ]);
}

const consoleLines = (page: Page) => {
  const lines: string[] = [];
  page.on("console", (message) => lines.push(message.text()));
  return lines;
};

test("counts each public page once, without queries or a profile", async ({ page }, testInfo) => {
  const { sent, requests, named, paths, started } = await collect(page);
  const lines = consoleLines(page);
  await page.goto("/?utm_source=newsletter&gclid=click-1&email=ada.lovelace@example.com#pricing", {
    referer: "https://news.example/story?reader=lovelace",
  });
  await started();

  await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
  await expect(page).toHaveURL("/pricing");
  await expect.poll(paths).toEqual(["/", "/pricing"]);
  await page.goBack();
  await expect.poll(paths).toEqual(["/", "/pricing", "/"]);

  const [first] = named("$pageview");
  expect(first!.properties).toMatchObject({
    $current_url: `${new URL(page.url()).origin}/`,
    utm_source: "newsletter",
    $referrer: "https://news.example/story",
    $process_person_profile: false,
  });
  const click = named("$autocapture")[0]!;
  expect(click.properties.$el_text).toBe("Pricing");
  expect(click.properties.$elements_chain).toContain('attr__href="/pricing"');
  await testInfo.attach("page view and click", {
    body: JSON.stringify([first, click], null, 2),
    contentType: "application/json",
  });

  await leave(page);
  await expect.poll(() => named("$pageleave").length).toBe(1);
  await settle(page);
  expect(JSON.stringify(sent)).not.toMatch(/lovelace|click-1|gclid|\btitle\b|\$set/);
  for (const url of requests) expect(url).toMatch(new RegExp(`^${HOST}/e/`));

  await expectListed(page);
  expect(lines.filter((line) => line.includes(HOST) && /policy/i.test(line))).toEqual([]);
});

test("loads after the page, apart from its own scripts", async ({ page }) => {
  const { started } = await collect(page);
  const scripts: { url: string; at: number; gzip: number }[] = [];
  page.on("requestfinished", async (request) => {
    if (request.resourceType() !== "script") return;
    const { responseBodySize } = await request.sizes();
    scripts.push({ url: request.url(), at: request.timing().startTime, gzip: responseBodySize });
  });
  await page.goto("/");
  await started();
  const loadedAt = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    return performance.timeOrigin + nav!.loadEventEnd;
  });
  const bundles = await Promise.all(
    scripts.map(async (s) => ({ ...s, text: await (await page.request.get(s.url)).text() })),
  );
  const library = bundles.filter((s) => s.text.includes("$autocapture"));
  expect(library.length).toBeGreaterThan(0);
  for (const chunk of library) expect(chunk.at).toBeGreaterThan(loadedAt);
  const size = library.reduce((sum, chunk) => sum + chunk.gzip, 0);
  console.log(`PostHog library: ${size} bytes compressed`);
  expect(size).toBeLessThan(95_000);
});

test("reports time and scrolling, and page speed", async ({ page }, testInfo) => {
  const { sent, named, started } = await collect(page);
  await page.goto("/");
  await started();
  await page.mouse.wheel(0, 1200);
  await settle(page);
  await leave(page);
  await expect.poll(() => named("$pageleave").length).toBe(1);
  await expect.poll(() => named("$web_vitals").length).toBeGreaterThan(0);
  const [left] = named("$pageleave");
  expect(left!.properties).toMatchObject({ $prev_pageview_pathname: "/" });
  expect(left!.properties.$prev_pageview_duration).toBeGreaterThan(1);
  expect(left!.properties.$prev_pageview_max_scroll).toBeGreaterThan(0);
  await testInfo.attach("leave and web vitals", {
    body: JSON.stringify(
      sent.filter((e) => e.event !== "$pageview"),
      null,
      2,
    ),
    contentType: "application/json",
  });
});

test("sends nothing from the app, nor its titles and addresses after leaving it", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { sent, named, paths, started } = await collect(page);
  const email = uniqueEmail("visitor");
  await signUpWithForm(page, email);
  const [receipt] = await seedReceipts(email, ["Cafe Merchant"]);
  await expect.poll(paths).toEqual(["/sign-up"]);
  await started();

  await page.getByRole("link", { name: "Receipts", exact: true }).first().click();
  await expect(page).toHaveURL(/\/app\/receipts/);
  await page.getByRole("link", { name: "Cafe Merchant" }).click();
  await expect(page).toHaveURL(new RegExp(receipt!));
  await settle(page);
  expect(paths()).toEqual(["/sign-up"]);

  // A client navigation out of the app, fired while the receipt page's title is still there.
  await page.evaluate(() => (document.title = "Cafe Merchant · ReceiptOCR"));
  await signOut(page);
  await expect.poll(paths).toEqual(["/sign-up", "/"]);
  // Nor how long they spent on the receipt, or how far they scrolled.
  const back = Object.keys(named("$pageview").at(-1)!.properties);
  expect(back.filter((key) => key.startsWith("$prev_pageview_"))).toEqual([]);

  // A full load whose referrer is an app page, as a new visitor: a known one keeps an earlier
  // referrer, which would hide this one.
  const second = uniqueEmail("visitor");
  await signUpWithForm(page, second);
  const [another] = await seedReceipts(second, ["Cafe Merchant"]);
  await page.goto(`/app/receipts/${another}`);
  await page.context().clearCookies({ name: /^ph_/ });
  await page.evaluate(() => {
    for (const storage of [localStorage, sessionStorage])
      for (const key of Object.keys(storage)) if (key.startsWith("ph_")) storage.removeItem(key);
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/pricing";
    link.click();
  });
  await expect.poll(() => paths().at(-1)).toBe("/pricing");
  expect(await page.evaluate(() => document.referrer)).toContain(another!);
  await settle(page);

  expect(named("$pageview").at(-1)!.properties).not.toHaveProperty("$referrer");
  // The library now remembers that referrer; it must not go out with a later page either.
  await page.getByRole("contentinfo").getByRole("link", { name: "Terms" }).click();
  await expect.poll(() => paths().at(-1)).toBe("/terms");
  await settle(page);
  expect(JSON.stringify(sent)).not.toMatch(/Merchant|\/app\/|@example\.com/);
  for (const id of [receipt!, another!]) expect(JSON.stringify(sent)).not.toContain(id);
});

const isMarked = async (page: Page) =>
  (await page.context().cookies()).some(({ name }) => name === LINKED_VISITS_COOKIE);
/**
 * What a sign-up's answer sets. This server runs without POSTHOG_KEY, so its own sign-ups link
 * nothing and set no mark; tests/lib/account-counts.int.test.ts checks that part.
 */
const mark = (page: Page) =>
  page
    .context()
    .addCookies([
      { name: LINKED_VISITS_COOKIE, value: "1", url: test.info().project.use.baseURL! },
    ]);

test("nothing after an email sign-up goes out under the visitor ID the account took", async ({
  page,
}) => {
  const { sent, named, paths, started } = await collect(page);
  await page.goto("/sign-up");
  await started();
  const before = named("$pageview")[0]!.properties;

  // As in production, where the address has to be confirmed: the page stays, for whoever is next.
  await page.route("**/api/auth/sign-up/email", async (route) => {
    await mark(page);
    await route.fulfill({ json: { token: null, user: { id: "u_1" } } });
  });
  await waitForAuthForm(page);
  await page.getByLabel("Name").fill("E2E User");
  await page.getByLabel("Email").fill(uniqueEmail("visitor"));
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByRole("heading", { name: "Confirm your email", exact: true }),
  ).toBeVisible();
  await settle(page);
  const signedUp = sent.length;

  await page.getByRole("link", { name: "ReceiptOCR home" }).first().click();
  await expect.poll(() => paths().at(-1)).toBe("/");
  await settle(page);
  const later = sent.slice(signedUp);
  expect(later.map((e) => e.properties.distinct_id)).not.toContain(before.distinct_id);
  expect(new Set(later.map((e) => e.properties.$device_id))).toEqual(new Set([before.$device_id]));
  expect(await isMarked(page)).toBe(false);
});

test("a sign-up that ends in the app, or comes back from Google, starts a new visitor ID too", async ({
  page,
}) => {
  const { named, paths, started } = await collect(page);
  const ids = () => {
    const { distinct_id, $device_id } = named("$pageview").at(-1)!.properties;
    return { visitor: distinct_id, device: $device_id };
  };
  await page.goto("/pricing");
  await started();
  const first = ids();
  await signUpWithForm(page, uniqueEmail("visitor"));
  expect(await isMarked(page)).toBe(false);
  await signOut(page);
  await expect.poll(() => paths().at(-1)).toBe("/");
  expect(ids()).toEqual(first);

  // Google and GitHub return with a full load.
  await mark(page);
  await page.goto("/pricing");
  await expect.poll(() => paths().at(-1)).toBe("/pricing");
  const second = ids();
  expect(second.visitor).not.toBe(first.visitor);
  expect(second.device).toBe(first.device);
  expect(await isMarked(page)).toBe(false);

  // Back to a page the browser kept from before that, with the old ID still in memory.
  await mark(page);
  await page.evaluate(
    () => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await page.getByRole("contentinfo").getByRole("link", { name: "Terms" }).click();
  await expect.poll(() => paths().at(-1)).toBe("/terms");
  expect(ids().visitor).not.toBe(second.visitor);
  expect(ids().device).toBe(first.device);
});

test("never sends what people type, answer or write to support", async ({ page }) => {
  const { sent, started } = await collect(page);
  await page.goto("/sign-in");
  await started();
  await page.getByLabel("Email").fill("typed-email@example.com");
  await page.getByLabel("Password", { exact: true }).fill("typed-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();

  await page.goto("/pricing");
  await page.getByRole("button", { name: "Help and feedback" }).click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Problem" }).click();
  await panel.getByLabel("Name").fill("Typed Name");
  await panel.getByLabel("Email").fill("typed-email@example.com");
  await panel.getByLabel("Message").fill("typed message");
  await panel.getByLabel("Message").blur();
  await page.keyboard.press("Escape");

  const question = page.getByRole("region", { name: "One question" });
  await question.locator("form").getByRole("button").first().click();
  await settle(page);

  expect(JSON.stringify(sent)).not.toMatch(/typed/i);
  const clicked = sent.filter((e) => e.event === "$autocapture").map((e) => e.properties);
  expect(JSON.stringify(clicked)).not.toMatch(/form|dialog|One question/);
});

test("counts only page views on the receipt-to-CSV page", async ({ page }) => {
  const { sent, started } = await collect(page);
  await page.goto("/receipt-to-csv");
  await started();
  // A click, then the way out: on other pages both would be sent.
  await page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" }).click();
  await page.keyboard.press("Escape");
  await leave(page);
  await expect.poll(() => sent.length).toBe(2);
  await settle(page);
  const here = sent.filter((e) => e.properties.$pathname === "/receipt-to-csv");
  expect(here.map((e) => e.event)).toEqual(["$pageview", "$pageleave"]);
  expect(sent).toHaveLength(2);
});

test.describe("when the visitor objects", () => {
  for (const [signal, property] of [
    ["Global Privacy Control", "globalPrivacyControl"],
    ["Do Not Track", "doNotTrack"],
  ] as const) {
    test(`${signal} keeps it from loading`, async ({ page }) => {
      const { requests } = await collect(page);
      await page.addInitScript((name) => {
        const value = name === "doNotTrack" ? "1" : true;
        Object.defineProperty(Navigator.prototype, name, { get: () => value });
      }, property);
      await page.goto("/");
      await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
      await expect(page).toHaveURL("/pricing");
      await settle(page);
      await settle(page);
      expect(requests).toEqual([]);
      await expect(card(page)).toHaveCount(0);
      const dialog = await openSettings(page);
      await expect(dialog).toContainText(
        `Your browser sends a ${signal} signal, so analytics is off.`,
      );
      for (const toggle of await dialog.getByRole("switch").all()) {
        await expect(toggle).toBeDisabled();
        await expect(toggle).not.toBeChecked();
      }
      // Nothing to accept, so nothing can say it was: Close, and the X in the corner.
      await expect(dialog.getByRole("button")).toHaveText(["Close", "Close"]);
      await dialog.getByRole("button", { name: "Close" }).first().click();
      await expect(dialog).toBeHidden();
      await expect(card(page)).toHaveCount(0);
      expect(await kept(page)).toEqual(nothingKept);
    });
  }

  test("a privacy signal turned on later deletes the ID", async ({ page }) => {
    const { requests, started } = await collect(page);
    await page.goto("/");
    await started();
    await expect.poll(() => visitorCookie(page)).toBeDefined();
    await page.addInitScript(() =>
      Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }),
    );
    // Away first, so that nothing from the page being left is counted below.
    await page.goto("about:blank");
    const before = requests.length;
    await page.goto("/pricing");
    await expect.poll(() => kept(page)).toEqual(nothingKept);
    await settle(page);
    await settle(page);
    expect(requests).toHaveLength(before);
    expect(await kept(page)).toEqual(nothingKept);
  });

  test("saving with analytics off stops the counts at once and after a reload", async ({
    page,
  }) => {
    const { requests, started, paths } = await collect(page);
    await page.goto("/pricing");
    await started();
    const dialog = await openSettings(page);
    // On before an answer, as it is already running.
    await expect(dialog.getByRole("switch", { name: "Analytics" })).toBeChecked();
    await dialog.getByRole("switch", { name: "Analytics" }).click();
    const before = requests.length;
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole("contentinfo").getByRole("link", { name: "Terms" }).click();
    await expect(page).toHaveURL("/terms");
    await page.goto("/");
    await settle(page);
    await settle(page);
    await expect(card(page)).toHaveCount(0);
    expect(requests).toHaveLength(before);
    expect(paths()).toEqual(["/pricing"]);
  });
});

async function openSettings(page: Page) {
  const settings = page.getByRole("contentinfo").getByRole("button", { name: "Cookie settings" });
  await waitForHydrated(settings);
  await settings.click();
  return page.getByRole("dialog", { name: "Cookie settings" });
}

async function turnOff(dialog: Locator) {
  const toggle = dialog.getByRole("switch", { name: "Analytics" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
}

test.describe("analytics cookies", () => {
  test("the ID is kept from the first visit, and Accept goes on with the same one", async ({
    page,
  }) => {
    const { named, started, paths } = await collect(page);
    await page.goto("/");
    await started();
    await expect.poll(() => visitorCookie(page)).toBeDefined();
    const cookie = await visitorCookie(page);
    // Host-only: other sites share the parent domain.
    expect(cookie!.domain).toBe(new URL(page.url()).hostname);
    const days = (cookie!.expires * 1000 - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(182);
    expect(days).toBeLessThanOrEqual(183);

    await page.reload();
    await expect.poll(paths).toEqual(["/", "/"]);
    await card(page).getByRole("button", { name: "Accept" }).click();
    await expect(card(page)).toContainText("Saved.");
    // The confirmation leaves by itself.
    await expect(card(page)).toHaveCount(0, { timeout: 8000 });

    await page.goto("/pricing");
    await expect.poll(paths).toEqual(["/", "/", "/pricing"]);
    await expect(card(page)).toHaveCount(0);
    const ids = new Set(named("$pageview").map((e) => e.properties.distinct_id));
    expect(ids.size).toBe(1);
    await expectListed(page);
  });

  test("a repeat visit doesn't extend it past the answer, and the card asks again after that", async ({
    page,
  }) => {
    const { started } = await collect(page);
    await savedChoice(page, 173, "v=2&analytics=1&marketing=0&pagecounts=1");
    await page.goto("/");
    await started();
    await expect.poll(() => visitorCookie(page)).toBeDefined();
    const cookie = await visitorCookie(page);
    expect((cookie!.expires * 1000 - Date.now()) / 86_400_000).toBeLessThanOrEqual(10);

    await savedChoice(page, 184, "v=2&analytics=1&marketing=0&pagecounts=1");
    await page.goto("/pricing");
    await expect(card(page)).toBeVisible();
  });

  test("Decline stops the counts and deletes the ID", async ({ page }) => {
    const { named, requests, started, paths } = await collect(page);
    await page.goto("/");
    await started();
    await expect.poll(() => visitorCookie(page)).toBeDefined();
    await card(page).getByRole("button", { name: "Decline" }).click();
    await expect(card(page)).toContainText("Saved.");
    await expect.poll(() => kept(page)).toEqual(nothingKept);
    const before = requests.length;
    await page.goto("/pricing");
    await settle(page);
    await settle(page);
    expect(requests).toHaveLength(before);
    expect(paths()).toEqual(["/"]);
    expect(named("$autocapture")).toEqual([]);
    await expect(card(page)).toHaveCount(0);
    expect(await kept(page)).toEqual(nothingKept);
  });

  test("withdrawing on a public page deletes it and stops the counts", async ({ page }) => {
    const { requests, started, paths } = await collect(page);
    await page.goto("/");
    await started();
    await card(page).getByRole("button", { name: "Accept" }).click();
    await expect.poll(() => visitorCookie(page)).toBeDefined();

    await turnOff(await openSettings(page));
    await expect.poll(() => kept(page)).toEqual(nothingKept);
    const before = requests.length;
    await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
    await expect(page).toHaveURL("/pricing");
    await settle(page);
    expect(requests).toHaveLength(before);
    expect(paths()).toEqual(["/"]);
    expect(await kept(page)).toEqual(nothingKept);
  });

  test.describe("in two windows", () => {
    /** Accepts in the first, then opens the second, which goes on with the same ID. */
    async function twoWindows(first: Page) {
      await collect(first);
      await first.goto("/");
      await card(first).getByRole("button", { name: "Accept" }).click();
      await expect.poll(() => visitorCookie(first)).toBeDefined();
      const second = await first.context().newPage();
      const events = await collect(second);
      await second.goto("/pricing");
      await events.started();
      return { second, ...events };
    }
    /** From the page's own code, so the window gets no focus event to notice the change by. */
    const goElsewhere = (page: Page) =>
      page
        .getByRole("contentinfo")
        .getByRole("link", { name: "Terms" })
        .evaluate((link: HTMLElement) => link.click());

    test("turning it off in one stops the other and brings nothing back", async ({ page }) => {
      const { second, sent } = await twoWindows(page);
      await turnOff(await openSettings(page));
      await expect.poll(() => kept(page)).toEqual(nothingKept);

      const before = sent.length;
      await goElsewhere(second);
      await expect(second).toHaveURL("/terms");
      await leave(second);
      await settle(second);
      expect(sent).toHaveLength(before);
      expect(await kept(second)).toEqual(nothingKept);
      expect(await kept(page)).toEqual(nothingKept);
    });
  });

  test("turning it off from inside the app deletes it and stops the counts", async ({ page }) => {
    const { requests, started } = await collect(page);
    await page.goto("/");
    await started();
    await card(page).getByRole("button", { name: "Accept" }).click();
    await signUpWithForm(page, uniqueEmail("withdraw"));
    // A full load, so PostHog's library isn't on the page.
    await page.goto("/app");
    expect(await visitorCookie(page)).toBeDefined();
    await expect(card(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Cookie settings" }).click();
    await turnOff(page.getByRole("dialog", { name: "Cookie settings" }));
    await expect.poll(() => kept(page)).toEqual(nothingKept);
    await expect(card(page)).toHaveCount(0);
    const before = requests.length;
    await page.goto("/pricing");
    await settle(page);
    await settle(page);
    expect(requests).toHaveLength(before);
  });
});

test.describe("the consent card", () => {
  test("asks again after an Accept all saved before the cookie existed", async ({ page }) => {
    const { started } = await collect(page);
    await savedChoice(page, 5, "v=1&analytics=1&marketing=0&pagecounts=1");
    await page.goto("/");
    await started();
    await expect(card(page)).toBeVisible();
  });

  test("honours an objection saved before the cookie existed", async ({ page }) => {
    const { requests } = await collect(page);
    await savedChoice(page, 5, "v=1&analytics=0&marketing=0&pagecounts=0");
    await page.goto("/");
    await settle(page);
    await settle(page);
    await expect(card(page)).toHaveCount(0);
    expect(requests).toEqual([]);
    expect(await kept(page)).toEqual(nothingKept);
  });

  test("offers equal choices without taking focus or being the largest paint", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/sign-in", "/pricing", "/terms"]) {
      await page.goto(path);
      await expect(card(page)).toBeVisible();
      expect(await page.evaluate(() => document.activeElement === document.body), path).toBe(true);
      const boxes = await Promise.all(
        ["Accept", "Decline", "Cookie settings"].map((name) =>
          card(page).getByRole("button", { name }).boundingBox(),
        ),
      );
      for (const box of boxes) expect(Math.round(box!.height), path).toBeGreaterThanOrEqual(44);
      expect(Math.round(boxes[0]!.width)).toBe(Math.round(boxes[1]!.width));
      const cardBox = await card(page).boundingBox();
      for (const help of await page.locator('[data-slot="support-launcher"]').all()) {
        const box = await help.boundingBox();
        expect(box!.y + box!.height, path).toBeLessThanOrEqual(cardBox!.y);
      }

      const { largestInCard, shift } = await page.evaluate(
        () =>
          new Promise<{ largestInCard: boolean; shift: number }>((resolve) => {
            let largest: Element | null = null;
            let moved = 0;
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries())
                largest = (entry as PerformanceEntry & { element: Element | null }).element;
            }).observe({ type: "largest-contentful-paint", buffered: true });
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                const { sources } = entry as PerformanceEntry & {
                  sources: { node: Element | null }[];
                };
                if (sources.some((s) => s.node?.closest?.('[aria-label="Cookie notice"]')))
                  moved += 1;
              }
            }).observe({ type: "layout-shift", buffered: true });
            setTimeout(
              () =>
                resolve({
                  largestInCard: Boolean(largest?.closest('[aria-label="Cookie notice"]')),
                  shift: moved,
                }),
              500,
            );
          }),
      );
      expect(largestInCard, path).toBe(false);
      expect(shift, path).toBe(0);
    }
  });

  for (const width of [390, 768]) {
    test(`at ${width} px the footer of the sign-in pages scrolls clear of it`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1024 });
      for (const path of ["/sign-in", "/sign-up"]) {
        await page.goto(path);
        await expect(card(page)).toBeVisible();
        const footer = page.getByRole("contentinfo");
        const controls = [
          ...(await footer.getByRole("link").all()),
          footer.getByRole("button", { name: "Cookie settings" }),
        ];
        const top = (await card(page).boundingBox())!.y;
        const isClear = async (control: Locator) => {
          const box = await control.boundingBox();
          return box!.y >= 0 && box!.y + box!.height <= top;
        };
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        for (const control of controls) expect(await isClear(control), path).toBe(true);

        // From the keyboard, focus alone brings each one into view.
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.getByRole("main").getByRole("link").last().focus();
        for (const control of controls) {
          await page.keyboard.press("Tab");
          await expect(control).toBeFocused();
          await expect.poll(() => isClear(control), path).toBe(true);
        }
      }
    });
  }

  test("its dialog keeps every answer in view, and hands focus to the confirmation", async ({
    page,
  }) => {
    for (const [width, height] of [
      [390, 664],
      [320, 640],
      [844, 390],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.context().clearCookies();
      await page.goto("/pricing");
      const settings = card(page).getByRole("button", { name: "Cookie settings" });
      expect(Math.round((await settings.boundingBox())!.height)).toBe(44);
      await settings.click();
      const dialog = page.getByRole("dialog", { name: "Cookie settings" });
      const answers = [
        dialog.getByRole("button", { name: "Save", exact: true }),
        dialog.getByRole("link", { name: "Cookie policy" }),
      ];
      const size = `${width}x${height}`;
      for (const answer of answers) await expect(answer, size).toBeInViewport({ ratio: 1 });
      // It opens at its top, with focus on the title.
      await expect(dialog.getByRole("heading", { name: "Cookie settings" })).toBeFocused();
      await expect(dialog.getByText("Necessary cookies are always on")).toBeInViewport({
        ratio: 1,
      });

      // The middle scrolls to its end between them.
      const toggle = dialog.getByRole("switch", { name: "Analytics" });
      await toggle.scrollIntoViewIfNeeded();
      await expect(toggle, size).toBeInViewport({ ratio: 1 });

      // Leaving without a choice goes back to the card; a choice leaves on its confirmation.
      await page.keyboard.press("Escape");
      await expect(settings).toBeFocused();
      await settings.click();
      await answers[0]!.click();
      const saved = page
        .getByText("Saved. You can change this in Cookie settings.")
        .and(page.locator("p[id]"));
      await expect(saved).toBeFocused();
    }
  });

  test("stays off private and token pages", async ({ page }) => {
    await page.goto("/");
    await expect(card(page)).toBeVisible();
    await page.goto("/reset-password?token=abc");
    await settle(page);
    await expect(card(page)).toHaveCount(0);
    await signUpWithForm(page, uniqueEmail("card"));
    for (const path of ["/app", "/app/settings", "/admin", "/accept-invitation/abc"]) {
      await page.goto(path);
      await settle(page);
      expect(new URL(page.url()).pathname).toMatch(/^\/(app|admin|accept-invitation)/);
      await expect(card(page), path).toHaveCount(0);
    }
  });
});
