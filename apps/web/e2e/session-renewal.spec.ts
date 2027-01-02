import { expect, test, type Page } from "@playwright/test";
import { openPage, query, signUp, uniqueEmail } from "./helpers";

const DAY = 24 * 60 * 60;
const now = () => Date.now() / 1000;

async function sessionCookie(page: Page) {
  const cookies = await page.context().cookies();
  return cookies.find((cookie) => cookie.name === "better-auth.session_token")!;
}

/** As if the user had signed in a day and a half ago: 5.5 of the 7 days are left. */
async function ageSession(page: Page, email: string) {
  await query(
    (sql) => sql`
      update session set expires_at = now() + interval '5.5 days',
        created_at = now() - interval '1.5 days', updated_at = now() - interval '1.5 days'
      where user_id = (select id from "user" where email = ${email})`,
  );
  const cookie = await sessionCookie(page);
  await page.context().addCookies([{ ...cookie, expires: now() + 5.5 * DAY }]);
}

const daysLeft = (email: string) =>
  query(async (sql) => {
    const [row] = await sql<{ days: number }[]>`
      select (extract(epoch from s.expires_at - now()) / 86400)::float8 as days
      from session s join "user" u on u.id = s.user_id where u.email = ${email}`;
    return row!.days;
  });

/** Every request the page's scripts make for the session. */
function watchSessionRequests(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/get-session")) seen.push(request.method());
  });
  return seen;
}

test("using the app renews the session cookie along with its row, once a day", async ({ page }) => {
  const email = uniqueEmail("renew");
  await signUp(page, email);
  await ageSession(page, email);
  const requests = watchSessionRequests(page);

  // Public pages leave the session alone.
  await openPage(page, "/pricing");
  expect(requests).toEqual([]);

  await openPage(page, "/app");
  await expect
    .poll(async () => (await sessionCookie(page)).expires - now(), { timeout: 15_000 })
    .toBeGreaterThan(6.9 * DAY);
  expect(await daysLeft(email)).toBeGreaterThan(6.9);
  expect(requests).toEqual(["POST"]);

  await openPage(page, "/app/receipts");
  await openPage(page, "/app");
  expect(requests).toEqual(["POST"]);
});
