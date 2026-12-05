import "server-only";
import { ensurePersonalWorkspace } from "@receipt-ocr/core";
import { asc, createDb, eq, member, organization, sql } from "@receipt-ocr/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auth, authEnabled, type Session } from "./auth";
import { authEnv } from "./env";
import { REQUESTED_PATH_HEADER } from "./redirect";
import { runtime } from "./runtime";
import { loadAdminAccess } from "./step-up-check";

/**
 * Single place for server-side session lookups, deduplicated per request.
 * Returns null when there is no valid session, including when auth isn't
 * configured: then nobody can be signed in and /app sends visitors to /sign-in.
 */
export const getSession = cache(async (): Promise<Session | null> => {
  if (!authEnabled) return null;
  // Always read the session row (the cookie cache is off in auth.ts too): a ban
  // or revoked session must apply on the next request. One indexed lookup.
  return auth.api.getSession({ headers: await headers(), query: { disableCookieCache: true } });
});

/** Session user id, or null when signed out. */
export async function getCurrentUserId(): Promise<string | null> {
  const session = await getSession();
  return session?.user.id ?? null;
}

/** For pages: redirects to /sign-in when there is no session. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) {
    // Set by proxy.ts for guarded paths; safeRedirect() re-validates it on /sign-in.
    const from = (await headers()).get(REQUESTED_PATH_HEADER);
    redirect(from ? `/sign-in?redirect=${encodeURIComponent(from)}` : "/sign-in");
  }
  return session;
}

/** True when the session user holds the admin role. */
export function isAdmin(session: Session | null): boolean {
  return session?.user.role === "admin";
}

/** Where a signed-in admin proves their second factor for this session. */
export const ADMIN_VERIFY_PATH = "/app/settings/security/verify";
export const ADMIN_ENROL_PATH = "/app/settings/security?required=admin";

/** Whether this admin session may use /admin: enrolled, and a factor proved this session. */
export const adminSessionAccess = cache((session: Session) => loadAdminAccess(session.session.id));

/**
 * For admin pages and server actions: requires a signed-in admin. Redirects
 * anonymous visitors to /sign-in and 404s non-admins (avoids leaking that the
 * admin area exists). An admin without a second factor goes to Settings →
 * Security, and one whose session hasn't proved it goes to the verify page.
 */
export async function requireAdmin(): Promise<Session> {
  const session = await requireAdminRole();
  const access = await adminSessionAccess(session);
  if (access === "enrol") redirect(ADMIN_ENROL_PATH);
  if (access === "verify") redirect(ADMIN_VERIFY_PATH);
  return session;
}

/** The admin role alone, for the verify page itself (outside /admin, so no redirect loop). */
export async function requireAdminRole(): Promise<Session> {
  const session = await requireSession();
  if (!isAdmin(session)) notFound();
  return session;
}

/** A workspace the signed-in user belongs to. */
export interface Membership {
  id: string;
  name: string;
  /** The signed-in user's role in it. */
  role: string;
  /** Someone besides the user is a member (the security nudge targets those). */
  shared: boolean;
}

/**
 * Every workspace the signed-in user belongs to, oldest membership first, read once per
 * request: the active scope, the switcher and the shared-workspace checks all come from it.
 * A user with none gets a personal workspace (self-heals a sign-up whose bootstrap failed).
 */
export const getMemberships = cache(async (): Promise<Membership[]> => {
  const session = await getSession();
  if (!session || !authEnv.databaseUrl) return [];
  const db = createDb(authEnv.databaseUrl);
  const read = () =>
    db
      .select({
        id: organization.id,
        name: organization.name,
        role: member.role,
        shared: sql<boolean>`exists (select 1 from member m2 where m2.organization_id = ${member.organizationId} and m2.user_id <> ${member.userId})`,
      })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .where(eq(member.userId, session.user.id))
      .orderBy(asc(member.createdAt));
  const rows = await read();
  if (rows.length > 0) return rows;
  const created = await runtime.runPromise(ensurePersonalWorkspace(session.user));
  return created ? read() : [];
});

/**
 * The workspace a request acts in, plus who is acting and their role.
 * Receipts are scoped to `organizationId`; `userId` is attribution only.
 *
 * Resolved through `member` on every request (deduplicated per request):
 * `session.activeOrganizationId` is only a preference, because Better Auth
 * leaves it set on a removed member's sessions.
 */
export interface ActiveScope {
  organizationId: string;
  userId: string;
  role: string;
  /** The admin's id when an admin is signed in as this user; their work never counts as the user's. */
  impersonatedBy?: string;
}

export const getActiveScope = cache(async (): Promise<ActiveScope | null> => {
  const session = await getSession();
  if (!session) return null;
  // A stale preference falls back to the oldest remaining membership.
  const memberships = await getMemberships();
  const active =
    memberships.find((m) => m.id === session.session.activeOrganizationId) ?? memberships[0];
  if (!active) return null;
  const scope: ActiveScope = {
    organizationId: active.id,
    userId: session.user.id,
    role: active.role,
  };
  const impersonatedBy = session.session.impersonatedBy;
  return impersonatedBy ? { ...scope, impersonatedBy } : scope;
});

/**
 * For pages and actions: requires a signed-in user who is in a workspace.
 * A session without a workspace must not bounce to /sign-in (which sends
 * signed-in users straight back to /app); the /app layout renders a
 * "not in a workspace" state before pages get here, so this throws.
 */
export async function requireActiveScope(): Promise<ActiveScope> {
  await requireSession();
  const scope = await getActiveScope();
  if (!scope) throw new Error("Signed-in user has no workspace");
  return scope;
}
