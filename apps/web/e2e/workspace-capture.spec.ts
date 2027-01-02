import { expect, test, type Locator, type Page } from "@playwright/test";
import { markSteppedUp, openPage, query, signUp, uniqueEmail } from "./helpers";

// Temporary: takes the PR's screenshots, then fails so CI keeps them. Removed before merging.
test.describe.configure({ retries: 0 });
test.use({ deviceScaleFactor: 2 });

const PAGE = "/app/settings/members";
type Theme = "light" | "dark";
type Role = "owner" | "admin" | "member";
const VARIANTS: [number, Theme][] = [
  [390, "light"],
  [390, "dark"],
  [1440, "light"],
  [1440, "dark"],
];

type Setup = {
  name?: string;
  role: Role;
  people?: [string, Role][];
  invites?: string[];
  receipts?: number;
  pro?: { payer: "me" | "other" | "gone"; cancelled?: boolean };
  only?: boolean;
};

async function team(page: Page, tag: string, setup: Setup) {
  const email = `pat.${tag}.${Math.random().toString(36).slice(2, 6)}@example.com`;
  await signUp(page, email);
  await query(async (sql) => {
    const [me] = await sql`select id from "user" where email = ${email}`;
    const id = uniqueEmail("org");
    await sql`update "user" set name = 'Pat Tester' where id = ${me!.id}`;
    await sql`update organization set name = 'Pat''s Workspace' where id in
              (select organization_id from member where user_id = ${me!.id})`;
    await sql`insert into organization (id, name, slug, created_at)
              values (${id}, ${setup.name ?? "Corner Shop"}, ${id}, now())`;
    if (setup.only) await sql`delete from member where user_id = ${me!.id}`;
    await sql`insert into member (id, organization_id, user_id, role, created_at)
              values (${`${id}-me`}, ${id}, ${me!.id}, ${setup.role}, now())`;
    let other: string | null = null;
    for (const [person, role] of setup.people ?? []) {
      const userId = `${id}-${person}`;
      const first = person.split(" ")[0]!.toLowerCase();
      const address = `${first}.${Math.random().toString(36).slice(2, 6)}@example.com`;
      await sql`insert into "user" (id, name, email, email_verified) values (${userId}, ${person}, ${address}, true)`;
      await sql`insert into member (id, organization_id, user_id, role, created_at)
                values (${userId}, ${id}, ${userId}, ${role}, now())`;
      if (role === "owner") other ??= userId;
    }
    for (const invite of setup.invites ?? []) {
      await sql`insert into invitation (id, organization_id, email, role, status, expires_at, created_at, inviter_id)
                values (${`${id}-${invite}`}, ${id}, ${invite}, 'member', 'pending', now() + interval '2 days', now(), ${me!.id})`;
    }
    await sql`insert into receipts (organization_id, user_id, merchant, receipt_date, category, currency,
                subtotal, tax, total, confidence, status)
              select ${id}, ${me!.id}, 'Test Shop', '2026-10-01', 'Groceries', 'USD', 10, 0.8, 10.8, 0.95, 'completed'
              from generate_series(1, ${setup.receipts ?? 0})`;
    if (setup.pro) {
      const payer = { me: me!.id as string, other, gone: null }[setup.pro.payer];
      await sql`insert into billing_subscriptions (organization_id, user_id, provider, provider_subscription_id,
                  provider_customer_id, status, price_id, plan, billing_interval, current_period_start,
                  current_period_end, cancel_at_period_end, provider_updated_at)
                values (${id}, ${payer}, 'paddle', ${id}, 'ctm_test', 'active', 'pri_test', 'pro', 'month',
                  now(), now() + interval '20 days', ${setup.pro.cancelled ?? false}, now())`;
    }
    await sql`update session set active_organization_id = ${id} where user_id = ${me!.id}`;
  });
  return email;
}

async function look(page: Page, width: number, theme: Theme, height = width === 390 ? 844 : 900) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
}

async function shoot(page: Page, name: string, fullPage = false) {
  const before = page.viewportSize()!;
  // A tall window instead of a stitched page, so the phone's tab bar stays at the bottom.
  if (fullPage) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: before.width, height });
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  if (fullPage) await page.setViewportSize(before);
  const width = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect.soft(width[0], `${name} scrolls sideways`).toBeLessThanOrEqual(width[1]!);
}

/** Every text in `root` under AA contrast, and every control under 44 px on a phone. */
async function audit(root: Locator, name: string) {
  const found = await root.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]) => {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1, 1);
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const light = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const out: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent!.trim();
      const parent = walker.currentNode.parentElement!;
      if (!text || !parent.checkVisibility() || parent.closest(".sr-only, :disabled")) continue;
      const behind: string[] = [];
      for (let e: Element | null = parent; e; e = e.parentElement)
        behind.unshift(getComputedStyle(e).backgroundColor);
      const a = light(paint(behind));
      const b = light(paint([...behind, getComputedStyle(parent).color]));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5 || parent.closest("[role=alert], [data-slot=alert]"))
        out.push(`contrast ${ratio.toFixed(2)}: ${text.slice(0, 60)}`);
    }
    if (window.innerWidth < 500)
      for (const control of element.querySelectorAll("button, input, [role=combobox]")) {
        const { width, height } = control.getBoundingClientRect();
        if (height > 1 && (height < 44 || width < 44))
          out.push(
            `target ${Math.round(width)}x${Math.round(height)}: ${control.outerHTML.slice(0, 90)}`,
          );
      }
    return out;
  });
  for (const line of found) console.log(`AUDIT ${name} | ${line}`);
}

const done = () => expect("captured").toBe("kept by CI");

const scenes: [string, Setup, boolean][] = [
  ["owner", { role: "owner", people: [["Olive Owner", "owner"]], receipts: 128 }, true],
  [
    "owner-pro-cancelled",
    {
      role: "owner",
      people: [
        ["Olive Owner", "owner"],
        ["Mia Manager", "admin"],
        ["Sam Member", "member"],
      ],
      invites: ["new.person@example.com"],
      receipts: 1240,
      pro: { payer: "me", cancelled: true },
    },
    true,
  ],
  [
    "blocked-only-owner-pays",
    {
      role: "owner",
      people: [
        ["Mia Manager", "admin"],
        ["Sam Member", "member"],
      ],
      receipts: 12,
      pro: { payer: "me" },
    },
    false,
  ],
  [
    "blocked-other-pays",
    { role: "owner", people: [["Olive Owner", "owner"]], receipts: 12, pro: { payer: "other" } },
    false,
  ],
  [
    "blocked-payer-gone",
    { role: "owner", people: [["Olive Owner", "owner"]], receipts: 12, pro: { payer: "gone" } },
    false,
  ],
  [
    "manager",
    {
      role: "admin",
      people: [
        ["Olive Owner", "owner"],
        ["Mia Manager", "admin"],
        ["Sam Member", "member"],
      ],
      invites: ["new.person@example.com"],
      pro: { payer: "other" },
    },
    false,
  ],
  ["member", { role: "member", people: [["Olive Owner", "owner"]] }, false],
  ["alone", { role: "owner", receipts: 1, only: true }, false],
  [
    "long-name",
    { role: "owner", name: "W".repeat(80), people: [["Olive Owner", "owner"]], receipts: 128 },
    true,
  ],
];

for (const [scene, setup, dialogs] of scenes) {
  test(`capture ${scene}`, async ({ page }) => {
    test.setTimeout(180_000);
    await team(page, "capture", setup);
    for (const [width, theme] of VARIANTS) {
      const at = `${scene}@${width}-${theme}`;
      await look(page, width, theme);
      await openPage(page, PAGE);
      const nudge = page.getByRole("button", { name: "Dismiss for 30 days" });
      if (await nudge.isVisible()) {
        await nudge.click();
        await expect(nudge).toBeHidden();
      }
      await shoot(page, at, true);
      await audit(page.locator("#main-content"), at);
      if (scene === "manager") {
        await page.getByRole("combobox", { name: "Role", exact: true }).click();
        await shoot(page, `${scene}-roles@${width}-${theme}`);
        await page.keyboard.press("Escape");
      }
      if (dialogs || scene === "member") {
        await page.getByRole("button", { name: "Leave workspace" }).click();
        await shoot(page, `${scene}-leave@${width}-${theme}`);
        await audit(page.getByRole("alertdialog"), `${at} leave`);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("alertdialog")).toBeHidden();
      }
      if (dialogs || scene === "alone") {
        await page.getByRole("button", { name: "Delete workspace" }).click();
        await shoot(page, `${scene}-delete@${width}-${theme}`);
        await audit(page.getByRole("alertdialog"), `${at} delete`);
        await page.keyboard.press("Escape");
      }
      if (scene === "owner" || scene === "member") {
        await openPage(page, "/app/settings");
        await shoot(page, `${scene}-settings@${width}-${theme}`);
      }
    }
    done();
  });
}

test("capture short screen and landing", async ({ page }) => {
  test.setTimeout(120_000);
  const name = "W".repeat(80);
  const email = await team(page, "short", {
    role: "owner",
    name,
    people: [["Olive Owner", "owner"]],
    receipts: 128,
  });
  // About what an iPhone leaves above its keyboard.
  await look(page, 390, "dark", 400);
  await openPage(page, PAGE);
  await page.getByRole("button", { name: "Delete workspace" }).click();
  await shoot(page, "short-delete-top@390-dark");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("textbox").fill(name);
  await dialog.getByRole("button", { name: "Delete workspace" }).scrollIntoViewIfNeeded();
  await shoot(page, "short-delete-bottom@390-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole("button", { name: "Delete workspace" }).click();
  await shoot(page, "delete-identity@390-dark");
  await page.keyboard.press("Escape");
  await expect(dialog.getByText("Nothing was deleted.")).toBeVisible();
  await shoot(page, "delete-nothing-deleted@390-dark");
  await markSteppedUp(email);
  await dialog.getByRole("button", { name: "Delete workspace" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText(/^You're now in/)).toBeVisible();
  await shoot(page, "delete-landed@390-dark");
  done();
});

test("capture name errors", async ({ page }) => {
  await team(page, "name", { role: "owner" });
  for (const [width, theme] of VARIANTS) {
    await look(page, width, theme);
    await openPage(page, PAGE);
    await page.getByLabel("Workspace name").fill("<Acme>");
    await page.getByRole("button", { name: "Save" }).click();
    await shoot(page, `name-error@${width}-${theme}`);
  }
  done();
});
