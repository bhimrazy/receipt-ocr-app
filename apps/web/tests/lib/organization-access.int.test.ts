/**
 * Every workspace endpoint Better Auth serves, called over HTTP by people who shouldn't get in,
 * against real Postgres. Each refused call is followed by one from someone who may make it, so a
 * request that is only malformed can't pass for a refusal.
 */
import {
  billingSubscriptions,
  createDb,
  eq,
  inArray,
  invitation,
  jobs,
  member,
  organization,
  receiptGroups,
  receipts,
  session,
  sql,
  user,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cheapPasswords } from "../cheap-passwords";

const sent: SendEmailInput[] = [];
vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

/** Whose request `lib/session` reads, for the one test that loads a page's scope. */
let visitor = new Headers();
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  headers: async () => visitor,
}));

const tag = `int-orgaccess-${Date.now()}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const NAMES = ["owner", "manager", "plain", "outsider", "invitee"] as const;
type Name = (typeof NAMES)[number];
type Person = { id: string; email: string; cookie: string };
type Params = Record<string, unknown>;

const db = createDb(process.env.DATABASE_URL ?? "");
let auth: typeof import("@/lib/auth").auth;
const people = {} as Record<Name, Person>;
/** One workspace per test: an owner, a manager (admin), a plain member, a pending invitation and a receipt. */
let orgId: string;
let invitationId: string;
const memberId = {} as Record<"owner" | "manager" | "plain", string>;

type Endpoint = {
  path: string;
  method: "GET" | "POST";
  /** Makes the same call once the `refused` have been turned away. */
  allowed: Name;
  refused: Name[];
  params: () => Params;
  /** Acts on the session's workspace when the request names none. */
  usesSession?: boolean;
  /** Also takes `organizationSlug`. */
  takesSlug?: boolean;
};
const managing = { allowed: "owner", refused: ["outsider", "plain"] } as const;
const belonging = { allowed: "plain", refused: ["outsider"] } as const;
const invited = { allowed: "invitee", refused: ["outsider", "plain"] } as const;
const here = () => ({ organizationId: orgId });

const endpoints = (
  [
    {
      path: "update",
      method: "POST",
      ...managing,
      usesSession: true,
      params: () => ({ ...here(), data: { name: "Taken over" } }),
    },
    {
      path: "invite-member",
      method: "POST",
      ...managing,
      usesSession: true,
      params: () => ({ ...here(), email: `${tag}-friend@example.com`, role: "member" }),
    },
    {
      path: "cancel-invitation",
      method: "POST",
      ...managing,
      params: () => ({ invitationId }),
    },
    {
      path: "remove-member",
      method: "POST",
      ...managing,
      usesSession: true,
      params: () => ({ ...here(), memberIdOrEmail: memberId.manager }),
    },
    {
      path: "update-member-role",
      method: "POST",
      ...managing,
      usesSession: true,
      params: () => ({ ...here(), memberId: memberId.manager, role: "member" }),
    },
    { path: "list-invitations", method: "GET", ...managing, usesSession: true, params: here },
    {
      path: "get-organization",
      method: "GET",
      ...belonging,
      usesSession: true,
      takesSlug: true,
      params: here,
    },
    {
      path: "get-full-organization",
      method: "GET",
      ...belonging,
      usesSession: true,
      takesSlug: true,
      params: here,
    },
    {
      path: "list-members",
      method: "GET",
      ...belonging,
      usesSession: true,
      takesSlug: true,
      params: here,
    },
    {
      path: "get-active-member-role",
      method: "GET",
      ...belonging,
      usesSession: true,
      takesSlug: true,
      params: () => ({ ...here(), userId: people.owner.id }),
    },
    {
      path: "has-permission",
      method: "POST",
      ...belonging,
      usesSession: true,
      params: () => ({ ...here(), permissions: { organization: ["update"] } }),
    },
    { path: "set-active", method: "POST", ...belonging, takesSlug: true, params: here },
    { path: "leave", method: "POST", ...belonging, params: here },
    { path: "get-invitation", method: "GET", ...invited, params: () => ({ id: invitationId }) },
    { path: "accept-invitation", method: "POST", ...invited, params: () => ({ invitationId }) },
    { path: "reject-invitation", method: "POST", ...invited, params: () => ({ invitationId }) },
  ] satisfies (Omit<Endpoint, "refused"> & { refused: readonly Name[] })[]
).map((endpoint): Endpoint => ({ ...endpoint, refused: [...endpoint.refused] }));

/** Our hook deletes the receipts and queues their files, so it gets a test of its own. */
const DELETE = { path: "delete", method: "POST" } as const;
/** Takes no workspace from the request: it only ever reads the session's. */
const ACTIVE_MEMBER = { path: "get-active-member", method: "GET" } as const;
/** About the caller's own account, whoever they are. */
const OWN_ACCOUNT = ["create", "check-slug", "list", "list-user-invitations"];

function call(
  name: Name | "nobody",
  { path, method }: Pick<Endpoint, "path" | "method">,
  params: Params = {},
) {
  const url = new URL(`${origin}/api/auth/organization/${path}`);
  if (method === "GET") {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
  }
  return auth.handler(
    new Request(url, {
      method,
      headers: {
        cookie: name === "nobody" ? "" : people[name].cookie,
        origin,
        "content-type": "application/json",
      },
      body: method === "POST" ? JSON.stringify(params) : undefined,
    }),
  );
}

const stored = async () => ({
  workspace: await db.select().from(organization).where(eq(organization.id, orgId)),
  members: await db
    .select()
    .from(member)
    .where(eq(member.organizationId, orgId))
    .orderBy(member.id),
  invitations: await db
    .select()
    .from(invitation)
    .where(eq(invitation.organizationId, orgId))
    .orderBy(invitation.id),
  receipts: await db.select().from(receipts).where(eq(receipts.organizationId, orgId)),
  groups: await db.select().from(receiptGroups).where(eq(receiptGroups.organizationId, orgId)),
  jobs: await db
    .select({ kind: jobs.kind, payload: jobs.payload })
    .from(jobs)
    .where(eq(jobs.organizationId, orgId)),
});

const openWorkspace = async (name: Name) =>
  (
    await db
      .select({ id: session.activeOrganizationId })
      .from(session)
      .where(eq(session.userId, people[name].id))
  )[0]?.id;
const open = (name: Name, organizationId: string) =>
  db
    .update(session)
    .set({ activeOrganizationId: organizationId })
    .where(eq(session.userId, people[name].id));

const paidBy = (name: Name) =>
  db.insert(billingSubscriptions).values({
    organizationId: orgId,
    userId: people[name].id,
    provider: "paddle",
    providerSubscriptionId: `${tag}-${orgId}`,
    providerCustomerId: `${tag}-${orgId}`,
    status: "active",
    plan: "pro",
    providerUpdatedAt: new Date(),
  });
const makeOwner = (name: "manager" | "plain") =>
  db.update(member).set({ role: "owner" }).where(eq(member.id, memberId[name]));
const leave = (name: Name) => call(name, { path: "leave", method: "POST" }, here());
const remove = (by: Name, target: keyof typeof memberId) =>
  call(
    by,
    { path: "remove-member", method: "POST" },
    { ...here(), memberIdOrEmail: memberId[target] },
  );
const setRole = (by: Name, target: keyof typeof memberId, role: string) =>
  call(
    by,
    { path: "update-member-role", method: "POST" },
    { ...here(), memberId: memberId[target], role },
  );

/** Sends these together: each is held at the workspace's lock until all of them have reached it. */
async function together(send: (() => Promise<Response>)[]) {
  let responses: Promise<Response[]> | undefined;
  await db.transaction(async (tx) => {
    await tx.select().from(organization).where(eq(organization.id, orgId)).for("update");
    responses = Promise.all(send.map((request) => request()));
    await expect
      .poll(
        async () => {
          const { rows } = await db.execute<{ waiting: number }>(
            sql`select count(*)::int as waiting from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
          );
          return rows[0]!.waiting;
        },
        { timeout: 10_000 },
      )
      .toBe(send.length);
  });
  return responses!;
}

/** Refused for who is asking (400, 401 or 403: Better Auth uses all three), with nothing changed. */
async function expectRefused(
  response: Promise<Response>,
  before: Awaited<ReturnType<typeof stored>>,
) {
  const { status } = await response;
  expect([400, 401, 403]).toContain(status);
  expect(await stored()).toEqual(before);
  expect(sent).toEqual([]);
}

describe("workspace endpoints", () => {
  beforeAll(async () => {
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
    for (const name of NAMES) {
      const email = `${tag}-${name}@example.com`;
      const { headers, response } = await auth.api.signUpEmail({
        body: { email, password: "int-password-123", name },
        returnHeaders: true,
      });
      const cookie = headers
        .getSetCookie()
        .map((c) => c.split(";")[0]!)
        .filter((c) => c.includes("session_token=") && !c.endsWith("="))
        .join("; ");
      people[name] = { id: response.user.id, email, cookie };
    }
    const ids = NAMES.map((name) => people[name].id);
    await db.update(user).set({ emailVerified: true, plan: "pro" }).where(inArray(user.id, ids));
    // Everyone has just confirmed it's them, so that check can't be what refuses a call.
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(inArray(session.userId, ids));
  }, 60_000);

  beforeEach(async () => {
    orgId = crypto.randomUUID();
    invitationId = crypto.randomUUID();
    await db
      .insert(organization)
      .values({ id: orgId, name: "Books", slug: `${tag}-${orgId}`, createdAt: new Date() });
    for (const [name, role] of [
      ["owner", "owner"],
      ["manager", "admin"],
      ["plain", "member"],
    ] as const) {
      memberId[name] = crypto.randomUUID();
      await db.insert(member).values({
        id: memberId[name],
        organizationId: orgId,
        userId: people[name].id,
        role,
        createdAt: new Date(),
      });
    }
    await db.insert(invitation).values({
      id: invitationId,
      organizationId: orgId,
      email: people.invitee.email,
      role: "member",
      status: "pending",
      inviterId: people.owner.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await db.insert(receiptGroups).values({
      organizationId: orgId,
      name: "Travel",
      color: "emerald",
      createdBy: people.plain.id,
    });
    await db.insert(receipts).values({
      organizationId: orgId,
      userId: people.plain.id,
      status: "failed",
      fileName: "lunch.jpg",
      imageObjectKey: `${tag}/${orgId}.jpg`,
    });
    sent.length = 0;
  });

  afterAll(async () => {
    await db.delete(jobs).where(sql`${jobs.payload}::text like ${`%${tag}%`}`);
    await db
      .delete(billingSubscriptions)
      .where(sql`${billingSubscriptions.providerSubscriptionId} like ${`${tag}%`}`);
    await db.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
    const ids = sql`(select id from "user" where email like ${`${tag}%`})`;
    await db.execute(sql`delete from jobs where user_id in ${ids}`);
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id in ${ids})`,
    );
    await db.delete(user).where(sql`${user.email} like ${`${tag}%`}`);
  });

  it("are all listed here, so a new one needs a decision", () => {
    const served = Object.values(auth.api)
      .map((endpoint) => (endpoint as { path?: string }).path)
      .filter((path) => path?.startsWith("/organization/"));
    expect(served.sort()).toEqual(
      [...endpoints.map(({ path }) => path), DELETE.path, ACTIVE_MEMBER.path, ...OWN_ACCOUNT]
        .map((path) => `/organization/${path}`)
        .sort(),
    );
  });

  it("delete is the owner's alone, and a refusal leaves the receipts and their files", async () => {
    const before = await stored();
    for (const name of ["nobody", "outsider", "plain", "manager"] as const) {
      await expectRefused(call(name, DELETE, here()), before);
    }
    expect((await call("owner", DELETE, here())).status).toBe(200);
    expect(await stored()).toEqual({
      workspace: [],
      members: [],
      invitations: [],
      receipts: [],
      groups: [],
      jobs: [{ kind: "storage.delete", payload: { keys: [before.receipts[0]!.imageObjectKey] } }],
    });
  });

  it.each(endpoints)(
    "$path is refused to $refused, and works for the $allowed",
    async (endpoint) => {
      const before = await stored();
      await expectRefused(call("nobody", endpoint, endpoint.params()), before);
      for (const name of endpoint.refused) {
        await expectRefused(call(name, endpoint, endpoint.params()), before);
        expect(await openWorkspace(name)).not.toBe(orgId);
      }
      const allowed = await call(endpoint.allowed, endpoint, endpoint.params());
      expect(allowed.status).toBe(200);
    },
  );

  it("don't open a workspace to an outsider who knows its slug", async () => {
    const before = await stored();
    const organizationSlug = before.workspace[0]!.slug;
    for (const endpoint of endpoints.filter(({ takesSlug }) => takesSlug)) {
      await expectRefused(call("outsider", endpoint, { organizationSlug }), before);
      expect((await call("plain", endpoint, { organizationSlug })).status).toBe(200);
    }
    expect(await openWorkspace("outsider")).not.toBe(orgId);
  });

  it("refuse a removed member whose session still has the workspace open", async () => {
    await open("plain", orgId);
    expect((await call("plain", ACTIVE_MEMBER)).status).toBe(200);
    const removal = { organizationId: orgId, memberIdOrEmail: memberId.plain };
    const remove = endpoints.find(({ path }) => path === "remove-member")!;
    expect((await call("owner", remove, removal)).status).toBe(200);

    const before = await stored();
    const bySession = endpoints.filter(({ usesSession }) => usesSession);
    for (const endpoint of [{ ...ACTIVE_MEMBER, params: here }, ...bySession]) {
      // A refusal may also close it, so each call starts from the same place.
      await open("plain", orgId);
      const params = { ...endpoint.params(), organizationId: undefined };
      await expectRefused(call("plain", endpoint, params), before);
    }
  });

  it("don't let the owner of another workspace reach a member here by naming their own", async () => {
    const before = await stored();
    const [own] = await db
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(eq(member.userId, people.outsider.id));
    for (const [path, params] of [
      ["remove-member", { memberIdOrEmail: memberId.plain }],
      ["update-member-role", { memberId: memberId.plain, role: "admin" }],
    ] as const) {
      await expectRefused(
        call("outsider", { path, method: "POST" }, { ...own, ...params }),
        before,
      );
    }
  });

  it("don't let an admin take over from the owner", async () => {
    const before = await stored();
    for (const [path, params] of [
      ["remove-member", { memberIdOrEmail: memberId.owner }],
      ["update-member-role", { memberId: memberId.owner, role: "member" }],
      ["update-member-role", { memberId: memberId.manager, role: "owner" }],
      ["invite-member", { email: `${tag}-friend@example.com`, role: "owner" }],
    ] as const) {
      await expectRefused(
        call("manager", { path, method: "POST" }, { ...here(), ...params }),
        before,
      );
    }
  });

  it("let a manager rename the workspace", async () => {
    const rename = { path: "update", method: "POST" } as const;
    const response = await call("manager", rename, { ...here(), data: { name: " Books & Co " } });
    expect(response.status).toBe(200);
    expect((await stored()).workspace[0]!.name).toBe("Books & Co");
  });

  it("keep everything, and the workspace open, when Pro has to be cancelled before a delete", async () => {
    await open("owner", orgId);
    await paidBy("owner");
    const before = await stored();
    await expectRefused(call("owner", DELETE, here()), before);
    expect(await openWorkspace("owner")).toBe(orgId);
  });

  it.each([
    ["two owners leave", () => [() => leave("owner"), () => leave("manager")]],
    [
      "one leaves and one steps down",
      () => [() => leave("owner"), () => setRole("manager", "manager", "member")],
    ],
    [
      "two owners step down",
      () => [
        () => setRole("owner", "owner", "admin"),
        () => setRole("manager", "manager", "member"),
      ],
    ],
    [
      "one is removed and one leaves",
      () => [() => remove("owner", "manager"), () => leave("owner")],
    ],
    [
      "two owners remove each other",
      () => [() => remove("owner", "manager"), () => remove("manager", "owner")],
    ],
  ])("keep one owner when %s together", async (_name, requests) => {
    await makeOwner("manager");
    const responses = await together(requests());
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    const refused = (await responses.find(({ status }) => status === 400)!.json()) as {
      code: string;
    };
    expect(refused.code).toMatch(/^YOU_CANNOT_LEAVE_THE_ORGANIZATION_/);
    expect((await stored()).members.filter(({ role }) => role === "owner")).toHaveLength(1);
  });

  it("let an owner go, or change role, while another stays", async () => {
    await makeOwner("manager");
    await makeOwner("plain");
    const role = async (name: keyof typeof memberId) =>
      (await stored()).members.find(({ id }) => id === memberId[name])?.role;
    expect((await setRole("owner", "manager", "owner")).status).toBe(200);
    expect(await role("manager")).toBe("owner");
    expect((await setRole("owner", "manager", "admin")).status).toBe(200);
    expect(await role("manager")).toBe("admin");
    expect((await leave("plain")).status).toBe(200);
    expect(await role("plain")).toBeUndefined();
  });

  it("keep a paying owner's role when they can't go yet", async () => {
    await makeOwner("manager");
    await paidBy("owner");
    const before = await stored();
    await expectRefused(leave("owner"), before);
    await expectRefused(setRole("manager", "owner", "member"), before);
    await expectRefused(remove("manager", "owner"), before);
  });

  it("leave someone who left their only workspace with a new, empty one", async () => {
    // Earlier tests left them in other workspaces.
    await db.delete(member).where(eq(member.userId, people.invitee.id));
    await db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: people.invitee.id,
      role: "member",
      createdAt: new Date(),
    });
    await open("invitee", orgId);
    const { getActiveScope } = await import("@/lib/session");
    visitor = new Headers({ cookie: people.invitee.cookie });
    expect(await getActiveScope()).toMatchObject({ organizationId: orgId, role: "member" });

    expect((await leave("invitee")).status).toBe(200);
    const scope = await getActiveScope();
    expect(scope).toMatchObject({ userId: people.invitee.id, role: "owner" });
    expect(scope!.organizationId).not.toBe(orgId);
    const moved = await db
      .select({ id: receipts.id })
      .from(receipts)
      .where(eq(receipts.organizationId, scope!.organizationId));
    expect(moved).toEqual([]);
    expect((await stored()).receipts).toHaveLength(1);
  });

  it("show a plain member no invitations, whose ids are the links to accept them", async () => {
    const full = { path: "get-full-organization", method: "GET" } as const;
    const invitations = async (name: Name) =>
      ((await (await call(name, full, here())).json()) as { invitations: { id: string }[] })
        .invitations;
    expect((await invitations("owner")).map(({ id }) => id)).toEqual([invitationId]);
    expect(await invitations("plain")).toEqual([]);
  });
});
