/**
 * Inviting, accepting and leaving a workspace, against real Postgres. Skipped unless INTEGRATION=1.
 */
import {
  and,
  appRateLimits,
  createDb,
  eq,
  inArray,
  invitation,
  member,
  organization,
  receiptGroups,
  session,
  sql,
  user,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INVITES_PER_ADDRESS_PER_HOUR, INVITES_PER_HOUR } from "@/lib/auth-guards";
import { INVITER_CANNOT_INVITE } from "@/lib/auth-errors";
import { logger } from "@/lib/log";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const release = { fails: false };
vi.mock("@receipt-ocr/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@receipt-ocr/core")>();
  return {
    ...core,
    releaseMemberGroups: (...args: Parameters<typeof core.releaseMemberGroups>) =>
      release.fails ? Effect.fail(new Error("no database")) : core.releaseMemberGroups(...args),
  };
});

const tag = `int-invite-${Date.now()}`;
type Role = "owner" | "admin" | "member";
type Person = { id: string; email: string; headers: Headers };

describe.skipIf(!enabled)("workspace invitations and leaving", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let owner: Person;
  let manager: Person;
  let guest: Person;
  let orgId: string;

  async function signUp(name: string): Promise<Person> {
    const email = `${tag}-${name}@example.com`;
    const { headers, response } = await auth.api.signUpEmail({
      body: { email, password: "int-password-123", name },
      returnHeaders: true,
    });
    // Better Auth only lets a confirmed address accept.
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, response.user.id));
    const cookie = headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .filter((c) => c?.includes("session_token="))
      .join("; ");
    return { id: response.user.id, email, headers: new Headers({ cookie }) };
  }

  const join = (person: Person, role: Role) =>
    db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: orgId,
      userId: person.id,
      role,
      createdAt: new Date(),
    });
  const memberOf = async (person: Person) =>
    (
      await db
        .select()
        .from(member)
        .where(and(eq(member.organizationId, orgId), eq(member.userId, person.id)))
    )[0];
  const invite = (from: Person, email: string, role: Role = "member", resend?: boolean) =>
    auth.api.createInvitation({
      headers: from.headers,
      body: { organizationId: orgId, email, role, resend },
    });
  const accept = (id: string) =>
    auth.api.acceptInvitation({ headers: guest.headers, body: { invitationId: id } });
  const ban = (person: Person, banExpires: Date | null) =>
    db.update(user).set({ banned: true, banExpires }).where(eq(user.id, person.id));
  const inAnHour = () => new Date(Date.now() + 3_600_000);
  const anHourAgo = () => new Date(Date.now() - 3_600_000);
  const group = (organizationId: string, person: Person, name: string) =>
    db
      .insert(receiptGroups)
      .values({ organizationId, name, color: "emerald", createdBy: person.id })
      .returning({ id: receiptGroups.id })
      .then(([row]) => row!.id);
  const creator = async (id: string) =>
    (await db.select().from(receiptGroups).where(eq(receiptGroups.id, id)))[0]?.createdBy;
  const stored = async (id: string) =>
    (await db.select().from(invitation).where(eq(invitation.id, id)))[0];
  const refused = { status: "FORBIDDEN", body: INVITER_CANNOT_INVITE };
  const tooMany = { status: "TOO_MANY_REQUESTS" };

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
    owner = await signUp("owner");
    manager = await signUp("manager");
    guest = await signUp("guest");
    await db.update(user).set({ plan: "pro" }).where(eq(user.id, owner.id));
    // Making someone an owner, by role or by invitation, needs a step-up.
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(inArray(session.userId, [owner.id, manager.id]));
  }, 60_000);

  beforeEach(async () => {
    orgId = crypto.randomUUID();
    await db
      .insert(organization)
      .values({ id: orgId, name: "Books", slug: `${tag}-${orgId}`, createdAt: new Date() });
    await join(owner, "owner");
    await join(manager, "admin");
    await db
      .delete(appRateLimits)
      .where(
        sql`${appRateLimits.key} like any (array[${`invite:${owner.id}%`}, ${`invite:${manager.id}%`}])`,
      );
    await db
      .update(user)
      .set({ banned: false, banExpires: null })
      .where(sql`${user.email} like ${`${tag}%`}`);
    release.fails = false;
    sent.length = 0;
  });

  afterAll(async () => {
    await db.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
    const people = sql`(select id from "user" where email like ${`${tag}%`})`;
    await db.execute(sql`delete from jobs where user_id in ${people}`);
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id in ${people})`,
    );
    await db.delete(user).where(sql`${user.email} like ${`${tag}%`}`);
  });

  it("adds the invitee while the inviter can still invite", async () => {
    const { id } = await invite(manager, guest.email);
    await accept(id);
    expect((await memberOf(guest))?.role).toBe("member");
    expect((await stored(id))?.status).toBe("accepted");
  });

  it("needs an inviter who is still in the workspace", async () => {
    const { id } = await invite(manager, guest.email, "admin");
    await auth.api.removeMember({
      headers: owner.headers,
      body: { organizationId: orgId, memberIdOrEmail: manager.email },
    });
    // What the invitation page shows as it loads.
    await expect(
      auth.api.getInvitation({ headers: guest.headers, query: { id } }),
    ).rejects.toMatchObject({
      body: { code: "INVITER_IS_NO_LONGER_A_MEMBER_OF_THE_ORGANIZATION" },
    });
    await expect(accept(id)).rejects.toMatchObject(refused);
    expect(await memberOf(guest)).toBeUndefined();
    expect((await stored(id))?.status).toBe("pending");

    // Someone who can invite sends a new one, which replaces it.
    const again = await invite(owner, guest.email);
    expect((await stored(id))?.status).toBe("canceled");
    await accept(again.id);
    expect((await memberOf(guest))?.role).toBe("member");
  });

  it("needs an inviter who can still grant the invited role", async () => {
    const asMember = await invite(manager, guest.email);
    const { id: managerId } = (await memberOf(manager))!;
    const setRole = (role: Role) =>
      auth.api.updateMemberRole({
        headers: owner.headers,
        body: { organizationId: orgId, memberId: managerId, role },
      });
    await setRole("member");
    await expect(accept(asMember.id)).rejects.toMatchObject(refused);

    await setRole("owner");
    const asOwner = await invite(manager, guest.email, "owner");
    await setRole("admin");
    await expect(accept(asOwner.id)).rejects.toMatchObject(refused);
    expect(await memberOf(guest)).toBeUndefined();
  });

  it("needs an inviter without an active ban", async () => {
    const { id } = await invite(manager, guest.email);
    for (const until of [null, inAnHour()]) {
      await ban(manager, until);
      await expect(accept(id)).rejects.toMatchObject(refused);
    }
    expect(await memberOf(guest)).toBeUndefined();
    await ban(manager, anHourAgo());
    await accept(id);
    expect((await memberOf(guest))?.role).toBe("member");
  });

  it("lists which pending invites can still be accepted", async () => {
    const { loadWorkspaceMembers } = await import("@/lib/workspace-members");
    const to = (name: string) => `${tag}-${name}@example.com`;
    // Straight into the table: more of them than the plan has room for.
    const pending = (name: string, inviterId: string, role: Role, status = "pending") =>
      db.insert(invitation).values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        email: to(name),
        role,
        status,
        inviterId,
        expiresAt: inAnHour(),
      });
    await pending("by-owner", owner.id, "owner");
    await pending("by-manager", manager.id, "admin");
    await pending("owner-by-manager", manager.id, "owner");
    await pending("by-former-member", guest.id, "member");
    await pending("cancelled", owner.id, "member", "canceled");
    const load = (who: typeof owner) =>
      loadWorkspaceMembers({ organizationId: orgId, userId: who.id }, who.headers);
    const usable = async () => {
      const workspace = await load(owner);
      return Object.fromEntries(workspace!.invitations.map((i) => [i.email, i.usable]));
    };
    const now = {
      [to("by-owner")]: true,
      [to("by-manager")]: true,
      [to("owner-by-manager")]: false,
      [to("by-former-member")]: false,
    };
    expect(await usable()).toEqual(now);
    const sent = (await load(owner))!.invitations.filter((i) => i.mine).map((i) => i.email);
    expect(sent).toEqual([to("by-owner")]);
    await ban(manager, inAnHour());
    expect(await usable()).toEqual({ ...now, [to("by-manager")]: false });
    await ban(manager, anHourAgo());
    expect(await usable()).toEqual(now);
    await expect(load(guest)).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });

  it("has no invitation left once the inviter's account is deleted", async () => {
    const leaver = await signUp("leaver");
    await join(leaver, "admin");
    const { id } = await invite(leaver, guest.email);
    await db.delete(user).where(eq(user.id, leaver.id));
    await expect(accept(id)).rejects.toMatchObject({ body: { code: "INVITATION_NOT_FOUND" } });
  });

  it("counts every send and resend once, and leaves the pending invitation alone when over", async () => {
    const mails = () => sent.filter((mail) => mail.to === guest.email).length;
    let last = await invite(owner, guest.email);
    for (let i = 1; i < INVITES_PER_ADDRESS_PER_HOUR; i++) {
      last = await invite(owner, guest.email, "member", true);
      expect(mails()).toBe(i + 1);
    }
    for (const resend of [true, false]) {
      await expect(invite(owner, guest.email, "member", resend)).rejects.toMatchObject(tooMany);
    }
    expect(mails()).toBe(INVITES_PER_ADDRESS_PER_HOUR);
    expect(await stored(last.id)).toMatchObject({ status: "pending", expiresAt: last.expiresAt });

    const [total] = await db
      .select({ count: appRateLimits.count })
      .from(appRateLimits)
      .where(eq(appRateLimits.key, `invite:${owner.id}`));
    expect(total?.count).toBe(INVITES_PER_ADDRESS_PER_HOUR + 2);
    // The rest of the hour's invitations, resends included, go to other people.
    await db
      .update(appRateLimits)
      .set({ count: INVITES_PER_HOUR - 1 })
      .where(eq(appRateLimits.key, `invite:${owner.id}`));
    const other = `${tag}-other@example.com`;
    await invite(owner, other, "member", true);
    await expect(invite(owner, other, "member", true)).rejects.toMatchObject(tooMany);
  });

  it("keeps the pending invitation when the workspace has no room for another", async () => {
    const first = await invite(owner, guest.email);
    const full = { status: "FORBIDDEN", body: { message: expect.stringMatching(/member/i) } };
    await db.update(user).set({ plan: "free" }).where(eq(user.id, owner.id));
    try {
      await expect(invite(owner, guest.email)).rejects.toMatchObject(full);
      expect((await stored(first.id))?.status).toBe("pending");
      // Someone outside the workspace gets Better Auth's answer, not how full it is.
      await expect(invite(guest, `${tag}-other@example.com`)).rejects.not.toMatchObject(full);
    } finally {
      await db.update(user).set({ plan: "pro" }).where(eq(user.id, owner.id));
    }
  });

  it("resends as a new invitation from whoever resends it", async () => {
    const first = await invite(manager, guest.email);
    await db.delete(member).where(eq(member.id, (await memberOf(manager))!.id));
    const second = await invite(owner, guest.email, "member", true);
    expect(second).toMatchObject({ inviterId: owner.id, status: "pending" });
    expect((await stored(first.id))?.status).toBe("canceled");
    expect(sent.at(-1)?.text).toContain(`/accept-invitation/${second.id}`);
    await accept(second.id);
    expect((await memberOf(guest))?.role).toBe("member");
  });

  it("leaving hands the member's groups to the workspace, there only", async () => {
    const elsewhere = (await db.select().from(member).where(eq(member.userId, manager.id))).find(
      (m) => m.organizationId !== orgId,
    )!.organizationId;
    const theirs = await group(orgId, manager, "Travel");
    const owners = await group(orgId, owner, "Office");
    const personal = await group(elsewhere, manager, "Home");

    // A refused leave changes nothing.
    await expect(
      auth.api.leaveOrganization({ headers: owner.headers, body: { organizationId: orgId } }),
    ).rejects.toThrow();
    expect(await creator(owners)).toBe(owner.id);

    await auth.api.leaveOrganization({ headers: manager.headers, body: { organizationId: orgId } });
    expect(await memberOf(manager)).toBeUndefined();
    expect(await creator(theirs)).toBeNull();
    expect(await creator(owners)).toBe(owner.id);
    expect(await creator(personal)).toBe(manager.id);
  });

  it("removing a member hands over their groups too", async () => {
    const theirs = await group(orgId, manager, "Travel");
    await auth.api.removeMember({
      headers: owner.headers,
      body: { organizationId: orgId, memberIdOrEmail: manager.email },
    });
    expect(await memberOf(manager)).toBeUndefined();
    expect(await creator(theirs)).toBeNull();
  });

  it("leaving succeeds when the groups can't be handed over, and logs it", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    release.fails = true;
    await auth.api.leaveOrganization({ headers: manager.headers, body: { organizationId: orgId } });
    expect(await memberOf(manager)).toBeUndefined();
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: "groups.release_member_failed",
        organization_id: orgId,
        user_id: manager.id,
      }),
    );
    error.mockRestore();
  });
});
