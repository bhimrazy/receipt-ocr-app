import "server-only";
import {
  giveUpOwnership,
  hitRateLimit,
  memberLimitCheck,
  mailboxKey,
  parseWorkspaceName,
  usableInvitations,
  WORKSPACE_ROLES,
  workspaceCreationCheck,
  userPaysForWorkspace,
  workspaceHasChargingSubscription,
} from "@receipt-ocr/core";
import { APIError } from "better-auth/api";
import { INVITER_CANNOT_INVITE, KEEPS_AN_OWNER } from "./auth-errors";
import { digestOf } from "./email-limits";
import { runtime } from "./runtime";

/** Invitations one user may send per hour, across all their workspaces. */
export const INVITES_PER_HOUR = 10;
/** Of those, how many may go to one mailbox (`mailboxKey`: aliases share the count). */
export const INVITES_PER_ADDRESS_PER_HOUR = 3;

/**
 * Better Auth organization hook: rejects unsafe workspace names with 400 and
 * stores the trimmed one. Updates that leave the name alone pass through.
 */
export async function validateWorkspaceName<T extends { name?: string }>(
  organization: T,
  { required }: { required: boolean },
): Promise<{ data: T } | void> {
  if (!required && organization.name === undefined) return;
  const parsed = parseWorkspaceName(organization.name);
  if (!parsed.ok) throw new APIError("BAD_REQUEST", { message: parsed.error });
  return { data: { ...organization, name: parsed.name } };
}

const ROLES: ReadonlySet<string> = new Set(WORKSPACE_ROLES);

/**
 * Better Auth organization hook: a membership or invitation role must be exactly
 * one of our roles, never a comma list such as "admin,owner" (GHSA-c85h: it would
 * let a workspace admin mint an owner). Better Auth 1.7.16+ trims roles before this runs.
 */
export function assertWorkspaceRole(role: unknown): void {
  if (typeof role !== "string" || !ROLES.has(role)) {
    throw new APIError("BAD_REQUEST", { message: "Choose member, admin or owner." });
  }
}

/**
 * Better Auth organization hook: accepting needs an inviter who could still send this invitation
 * (`usableInvitations`). Checking before Better Auth adds the member is enough: a change in between
 * ends the same as one just after.
 */
export async function assertInviterCanInvite(invitation: {
  id: string;
  organizationId: string;
  inviterId: string;
  role: string;
}): Promise<void> {
  const usable = await runtime.runPromise(
    usableInvitations(invitation.organizationId, [invitation]),
  );
  if (!usable.has(invitation.id)) throw new APIError("FORBIDDEN", INVITER_CANNOT_INVITE);
}

/**
 * Per-inviter caps on invitations: in all, and to one address. Better Auth's own limiter keys on
 * IP only, so without this one account could mail hundreds of addresses from rotating IPs. The
 * address cap is per inviter too, so nobody can use up someone else's.
 *
 * Called from `hooks.before`: by the time Better Auth runs an invitation hook it has cancelled the
 * address's pending invitation, which a refusal should leave alone.
 */
export async function limitInvitations(inviterId: string, email: unknown): Promise<void> {
  const hit = async (key: string, max: number, message: string) => {
    const { allowed, retryAfterSeconds } = await runtime.runPromise(
      hitRateLimit(key, 60 * 60 * 1000, max),
    );
    if (allowed) return;
    throw new APIError(
      "TOO_MANY_REQUESTS",
      { message },
      { "Retry-After": String(retryAfterSeconds) },
    );
  };
  await hit(`invite:${inviterId}`, INVITES_PER_HOUR, "Too many invitations. Try again later.");
  if (typeof email !== "string") return;
  await hit(
    `invite:${inviterId}:${digestOf(mailboxKey(email))}`,
    INVITES_PER_ADDRESS_PER_HOUR,
    "Too many invitations to this address. Try again later.",
  );
}

/**
 * Better Auth organization hooks: refuse an invitation, or its acceptance,
 * once the workspace is at its plan's member limit (pending invitations
 * count when inviting). Members already past the limit stay.
 */
export async function assertMemberRoom(
  organizationId: string,
  when: { kind: "invite"; email: string } | { kind: "accept" },
): Promise<void> {
  const check = await runtime.runPromise(memberLimitCheck(organizationId, when));
  if (!check.allowed) throw new APIError("FORBIDDEN", { message: check.message ?? undefined });
}

/**
 * `assertMemberRoom` for `hooks.before`, so that a full workspace refuses while the address's
 * pending invitation still stands. Someone who can't invite here is left for Better Auth to
 * refuse, without learning how full the workspace is.
 */
export async function assertInviteRoom(
  inviter: { user: { id: string }; session: Record<string, unknown> },
  body: unknown,
): Promise<void> {
  const { email, organizationId: asked } = (body ?? {}) as {
    email?: unknown;
    organizationId?: unknown;
  };
  // `||` as Better Auth does: an empty id means the active workspace too.
  const organizationId = asked || inviter.session.activeOrganizationId;
  if (typeof email !== "string" || typeof organizationId !== "string") return;
  const asMember = { id: "new", inviterId: inviter.user.id, role: "member" };
  const canInvite = await runtime.runPromise(usableInvitations(organizationId, [asMember]));
  if (canInvite.size > 0) await assertMemberRoom(organizationId, { kind: "invite", email });
}

/**
 * Better Auth organization hook: refuses a workspace past the creator's
 * ownership cap (Free 1, Pro 2) with a message that says why. This is the
 * server-side check; the switcher only hides the button.
 */
export async function assertCanCreateWorkspace(userId: string): Promise<void> {
  const check = await runtime.runPromise(workspaceCreationCheck(userId));
  if (!check.allowed) throw new APIError("FORBIDDEN", { message: check.message ?? undefined });
}

/**
 * Better Auth organization hooks and the leave path: the buyer of a
 * subscription that can still charge can't be removed, demoted or leave,
 * because only they can cancel it in the app.
 */
export async function assertBuyerStays(
  organizationId: string,
  userId: string,
  name: string,
  action: "remove" | "demote" | "leave",
): Promise<void> {
  if (!(await runtime.runPromise(userPaysForWorkspace(organizationId, userId)))) return;
  const message =
    action === "leave"
      ? "You pay for Pro on this workspace. Cancel the subscription in Plan and billing, or let it end, before leaving."
      : `${name} pays for Pro on this workspace. Cancel the subscription in Plan and billing, or let it end, before ${
          action === "remove" ? "removing them" : "changing their role"
        }.`;
  throw new APIError("BAD_REQUEST", { message });
}

/**
 * Better Auth organization hooks and the leave path: a workspace keeps an owner. Call it after
 * every other check: `giveUpOwnership` takes the owner role away, which a refused request must
 * never do. The codes are Better Auth's own.
 */
export async function assertOwnerStays(
  organizationId: string,
  userId: string,
  action: "remove" | "demote" | "leave",
): Promise<void> {
  if (await runtime.runPromise(giveUpOwnership(organizationId, userId))) return;
  throw new APIError("BAD_REQUEST", {
    code:
      action === "demote"
        ? "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER"
        : "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER",
    message: KEEPS_AN_OWNER,
  });
}

/**
 * Better Auth organization hook: a workspace whose subscription can still
 * charge (anything but canceled, unless the cancel is already scheduled; so
 * also past_due after its grace, paused and trialing) can't be deleted, or
 * Paddle would keep charging for a workspace that is gone.
 */
export async function assertNoLiveSubscription(organizationId: string): Promise<void> {
  if (await runtime.runPromise(workspaceHasChargingSubscription(organizationId))) {
    throw new APIError("BAD_REQUEST", {
      message:
        "Cancel this workspace's Pro subscription in Settings, Plan and billing before deleting it.",
    });
  }
}
