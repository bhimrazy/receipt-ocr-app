import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/http", () => ({
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));

const { READ_ONLY_MESSAGE, readOnlyRefusal } = await import("@/lib/read-only");

describe("readOnlyRefusal", () => {
  it("answers 403 for an impersonation session and nothing otherwise", async () => {
    const refused = readOnlyRefusal({ impersonatedBy: "admin-1" });
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toEqual({ error: READ_ONLY_MESSAGE });
    expect(readOnlyRefusal({ impersonatedBy: null })).toBeNull();
    expect(readOnlyRefusal(null)).toBeNull();
  });
});

const WEB = join(import.meta.dirname, "../..");

function files(dir: string, match: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path, match);
    return match(name) ? [path] : [];
  });
}

/**
 * The source of the top-level declaration `name` and of every other one in the file it reaches,
 * so one guarded handler doesn't vouch for its neighbours.
 */
function reachable(source: string, name: string): string {
  const declarations = new Map<string, string>();
  for (const block of source.split(/^(?=(?:export )?(?:async function|function|const) \w)/m)) {
    const declared = block.match(/^(?:export )?(?:async function|function|const) (\w+)/)?.[1];
    if (declared) declarations.set(declared, block);
  }
  const seen = new Set<string>();
  const visit = (current: string): string => {
    const block = declarations.get(current);
    if (!block || seen.has(current)) return "";
    seen.add(current);
    const names = [...declarations.keys()].filter((n) => new RegExp(`\\b${n}\\b`).test(block));
    return block + names.map(visit).join("");
  };
  return visit(name);
}

/**
 * Every write route handler, as "METHOD /path". Each one either calls readOnlyRefusal or is
 * listed here with why it needs no check. A new write route fails this test until it is sorted.
 */
const ROUTES_EXEMPT: Record<string, string> = {
  "POST /api/auth/[...all]": "Better Auth: stepUpGate refuses account and workspace writes",
  "POST /api/billing/paddle/webhook": "Paddle's signed webhook, no session",
  "POST /api/consent": "a cookie for the visitor's own browser",
  "POST /api/contact": "public contact form, no session",
  "POST /api/csp-report": "browser reports, no session",
  "POST /api/interest": "anonymous answer, no caller ids",
  "POST /api/jobs/drain": "cron secret, no session",
  "POST /api/newsletter/subscribe": "public form, no session",
  "POST /share-target": "redirects only; the service worker does the upload",
};

/** Reads that still count as taking the customer's data out. */
const READS_REFUSED = ["GET /api/receipts/export"];

function writeRoutes() {
  return files(join(WEB, "app"), (name) => name === "route.ts").flatMap((path) => {
    const source = readFileSync(path, "utf8");
    const route = `/${relative(join(WEB, "app"), path).replace(/\/?route\.ts$/, "")}`;
    const methods = [
      ...source.matchAll(/^export (?:const|async function) (POST|PUT|PATCH|DELETE|GET)\b/gm),
    ].map((m) => m[1]!);
    return methods
      .map((method) => ({
        key: `${method} ${route}`,
        guarded: reachable(source, method).includes("readOnlyRefusal("),
      }))
      .filter(({ key }) => !key.startsWith("GET ") || READS_REFUSED.includes(key));
  });
}

/**
 * Every server action. Admin files are exempt as a whole: requireAdmin needs the admin's own
 * session, and an impersonation session belongs to the customer.
 */
const ACTION_FILES_EXEMPT: Record<string, string> = {
  "app/admin/actions.ts": "requireAdmin",
  "app/admin/jobs/actions.ts": "requireAdmin",
  "app/newsletter/actions.ts": "a token from the email, no session",
};
const ACTIONS: Record<string, string> = {
  openBillingPortalAction: "checks impersonation",
  startCheckoutAction: "checks impersonation",
  setPasswordAction: "checks impersonation",
  sendVerificationAction: "checks impersonation",
  dismissSecurityPromptAction: "checks impersonation",
  recordUpgradeOpened: "checks impersonation",
  dismissUpgradeOffer: "checks impersonation",
  recordInstallOffer: "checks impersonation",
  stepUpOptionsAction: "reads the factors on offer; nothing changes",
  sendStepUpCodeAction: "checkStepUp refuses an impersonation session",
  verifyStepUpAction: "checkStepUp refuses an impersonation session",
  stopImpersonatingAction: "ends the impersonation itself",
};

function serverActions() {
  return ["app", "lib", "components"]
    .flatMap((dir) => files(join(WEB, dir), (name) => /\.tsx?$/.test(name)))
    .filter((path) => /^["']use server["']/.test(readFileSync(path, "utf8")))
    .map((path) => ({ file: relative(WEB, path), source: readFileSync(path, "utf8") }))
    .filter(({ file }) => !(file in ACTION_FILES_EXEMPT))
    .flatMap(({ file, source }) =>
      [...source.matchAll(/^export (?:async function|const) (\w+)/gm)].map((m) => ({
        file,
        name: m[1]!,
        source,
      })),
    );
}

describe("an impersonation session can't write", () => {
  it("has every write route refuse it, or say why not", () => {
    const routes = writeRoutes();
    expect(routes.length).toBeGreaterThan(10);
    const unsorted = routes
      .filter(({ key, guarded }) => !guarded && !(key in ROUTES_EXEMPT))
      .map(({ key }) => key);
    expect(unsorted).toEqual([]);
    const stale = Object.keys(ROUTES_EXEMPT).filter((key) => !routes.some((r) => r.key === key));
    expect(stale).toEqual([]);
  });

  it("keeps server actions in their own files, where the next test finds them", () => {
    const inline = ["app", "lib", "components"]
      .flatMap((dir) => files(join(WEB, dir), (name) => /\.tsx?$/.test(name)))
      .filter((path) => /^\s+["']use server["']/m.test(readFileSync(path, "utf8")));
    expect(inline).toEqual([]);
  });

  it("has every server action refuse it, or say why not", () => {
    const actions = serverActions();
    expect(actions.map((a) => a.name).sort()).toEqual(Object.keys(ACTIONS).sort());
    for (const { file, name, source } of actions) {
      if (ACTIONS[name] === "checks impersonation") {
        expect(reachable(source, name), `${file} ${name}`).toMatch(/impersonatedBy/);
      }
    }
  });
});
