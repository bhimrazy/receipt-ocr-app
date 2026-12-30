import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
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

type Exported = { name: string; node: ts.Node | undefined };

/**
 * A module's top-level declarations and its exports. An export whose code isn't in the file
 * (destructured, or re-exported from another module) has no node, so it can't count as guarded.
 */
function parse(source: string) {
  const file = ts.createSourceFile("m.tsx", source, ts.ScriptTarget.Latest, true);
  const declared = new Map<string, ts.Node>();
  const exported: Exported[] = [];
  for (const statement of file.statements) {
    const isExport =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const add = (name: string, node: ts.Node | undefined) => {
      if (node) declared.set(name, node);
      if (isExport) exported.push({ name, node });
    };
    if (ts.isFunctionDeclaration(statement) && statement.name) add(statement.name.text, statement);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) add(declaration.name.text, declaration);
        else {
          for (const element of declaration.name.elements) {
            if (ts.isBindingElement(element)) add(element.name.getText(file), undefined);
          }
        }
      }
    }
  }
  for (const statement of file.statements) {
    if (!ts.isExportDeclaration(statement)) continue;
    const clause = statement.exportClause;
    if (!clause || !ts.isNamedExports(clause)) {
      exported.push({ name: "*", node: undefined });
      continue;
    }
    for (const { name, propertyName } of clause.elements) {
      const local = (propertyName ?? name).text;
      exported.push({
        name: name.text,
        node: statement.moduleSpecifier ? undefined : declared.get(local),
      });
    }
  }
  return { declared, exported };
}

/**
 * Whether `node`, or a declaration in the same file it uses, matches. Follows identifiers in the
 * code only, so a comment never counts and one guarded handler doesn't vouch for its neighbours.
 */
function reaches(
  node: ts.Node | undefined,
  declared: Map<string, ts.Node>,
  matches: (node: ts.Node) => boolean,
): boolean {
  const seen = new Set<ts.Node>();
  const visit = (current: ts.Node): boolean => {
    if (matches(current)) return true;
    if (ts.isIdentifier(current)) {
      const target = declared.get(current.text);
      if (target && !seen.has(target)) {
        seen.add(target);
        if (visit(target)) return true;
      }
    }
    return ts.forEachChild(current, visit) ?? false;
  };
  return node ? visit(node) : false;
}

const callsReadOnlyRefusal = (node: ts.Node) =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "readOnlyRefusal";
const readsImpersonatedBy = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node) && node.name.text === "impersonatedBy";

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

/** The write methods (and `*`, which may hide one) a route module exports, and whether each refuses. */
function writeHandlers(source: string, reads: string[] = []) {
  const { declared, exported } = parse(source);
  return exported
    .filter(({ name }) => [...WRITE_METHODS, ...reads, "*"].includes(name))
    .map(({ name, node }) => ({
      method: name,
      guarded: reaches(node, declared, callsReadOnlyRefusal),
    }));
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
  return files(join(WEB, "app"), (name) => /^route\.tsx?$/.test(name)).flatMap((path) => {
    const route = `/${relative(join(WEB, "app"), path).replace(/\/?route\.tsx?$/, "")}`;
    const reads = READS_REFUSED.filter((key) => key.endsWith(` ${route}`)).map(
      (key) => key.split(" ")[0]!,
    );
    return writeHandlers(readFileSync(path, "utf8"), reads).map(({ method, guarded }) => ({
      key: `${method} ${route}`,
      guarded,
    }));
  });
}

/**
 * Every server action. Admin files are exempt as a whole: requireAdmin needs the admin's own
 * session, and an impersonation session belongs to the customer.
 */
const ACTION_FILES_EXEMPT: Record<string, string> = {
  "app/admin/actions.ts": "requireAdmin",
  "app/admin/jobs/actions.ts": "requireAdmin",
  "app/confirm-email/actions.ts": "a token from the email, no session",
  "app/newsletter/actions.ts": "a token from the email, no session",
};
const ACTIONS: Record<string, string> = {
  changeEmailAction: "checks impersonation",
  openBillingPortalAction: "checks impersonation",
  startCheckoutAction: "checks impersonation",
  setPasswordAction: "checks impersonation",
  sendVerificationAction: "checks impersonation",
  dismissSecurityPromptAction: "checks impersonation",
  recordUpgradeOpened: "checks impersonation",
  dismissUpgradeOffer: "checks impersonation",
  recordReceiptExported: "checks impersonation",
  recordAppOpened: "checks impersonation",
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
    .flatMap(({ file, source }) => {
      const { declared, exported } = parse(source);
      return exported.map(({ name, node }) => ({
        file,
        name,
        guarded: reaches(node, declared, readsImpersonatedBy),
      }));
    });
}

describe("the inventory's own reading of a route", () => {
  const guard = "const refused = readOnlyRefusal(scope); if (refused) return refused;";
  it.each([
    ["const", `export const POST = wrap(async () => { ${guard} });`, true],
    ["async function", `export async function POST() { ${guard} }`, true],
    ["function", `export function POST() { ${guard} }`, true],
    ["a shared handler", `function save() { ${guard} }\nexport const POST = wrap(save);`, true],
    ["a renamed export", `function save() { ${guard} }\nexport { save as POST };`, true],
    ["an unguarded function", "export function POST() {}", false],
    ["an unguarded renamed export", "function save() {}\nexport { save as POST };", false],
    ["a destructured export", "export const { POST } = handlers;", false],
    ["a re-export", 'export { POST } from "./other";', false],
    ["a star export", 'export * from "./other";', false],
    [
      "a guard named in a comment",
      "export function POST() { /* readOnlyRefusal(scope) */ }",
      false,
    ],
    [
      "a neighbour named in a comment",
      `export function POST() {}\n/** See save. */\nfunction save() { ${guard} }`,
      false,
    ],
  ])("reads %s", (_, source, guarded) => {
    expect(writeHandlers(source).map((h) => h.guarded)).toEqual([guarded]);
  });
});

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
    const unguarded = actions
      .filter(({ name, guarded }) => ACTIONS[name] === "checks impersonation" && !guarded)
      .map(({ file, name }) => `${file} ${name}`);
    expect(unguarded).toEqual([]);
  });
});
