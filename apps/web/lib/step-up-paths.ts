import type { StepUpAction } from "@receipt-ocr/core";
import { hasDeleteToken } from "./account-deletion";

/** Admin plugin endpoints that only read, or end an impersonation: no step-up. */
const ADMIN_READS = new Set([
  "/admin/list-users",
  "/admin/list-user-sessions",
  "/admin/get-user",
  "/admin/has-permission",
  "/admin/stop-impersonating",
]);

/**
 * Admin plugin endpoints that need an admin session with a proved second factor, reads included.
 * Ending an impersonation stays open: that session belongs to the customer, not the admin.
 */
export const isAdminEndpoint = (path: string) =>
  path.startsWith("/admin/") && path !== "/admin/stop-impersonating";

/** The admin plugin's `adminRoles` (lib/auth.ts), so the gate and the plugin agree on who is an admin. */
export const ADMIN_ROLES = ["admin"] as const;

/** Better Auth stores several roles comma-separated. */
export const hasAdminRole = (role: string | null | undefined) =>
  (role ?? "").split(",").some((part) => (ADMIN_ROLES as readonly string[]).includes(part.trim()));

export const ADMIN_VERIFY_REQUIRED = "ADMIN_VERIFY_REQUIRED";
export const ADMIN_VERIFY_MESSAGE =
  "Confirm it's you with your second factor before using admin tools.";

const FIXED: Record<string, StepUpAction> = {
  "/delete-user": "account.delete",
  "/change-email": "account.change_email",
  "/change-password": "account.change_password",
  // Better Auth's freshAge was its only guard, and freshAge is off (lib/auth.ts).
  "/unlink-account": "account.unlink",
  "/two-factor/enable": "two_factor.enable",
  "/two-factor/disable": "two_factor.disable",
  "/two-factor/generate-backup-codes": "two_factor.regenerate_backup_codes",
  "/passkey/delete-passkey": "passkey.remove",
  // Adding a passkey is checked, or a stolen session could add the thief's own.
  "/passkey/generate-register-options": "passkey.add",
  "/passkey/verify-registration": "passkey.add",
  "/organization/delete": "workspace.delete",
};

const grantsOwner = (body: unknown) => {
  const role = (body as { role?: unknown } | null)?.role;
  const roles = Array.isArray(role) ? role : [role];
  // Trimmed like Better Auth's parseRoleList, which stores " owner" as "owner".
  return roles.some(
    (value) =>
      typeof value === "string" && value.split(",").some((part) => part.trim() === "owner"),
  );
};

/**
 * The step-up action a Better Auth request needs, or null. Checked in a
 * global `hooks.before`, so calling the endpoint directly can't skip the
 * check the UI asks for.
 */
export function stepUpActionFor(path: string, body: unknown): StepUpAction | null {
  // Requesting deletion only emails a link; the link's token completes it from any session.
  if (path === "/delete-user" && hasDeleteToken(body)) return null;
  const fixed = FIXED[path];
  if (fixed) return fixed;
  if (path === "/organization/update-member-role" || path === "/organization/invite-member") {
    return grantsOwner(body) ? "workspace.transfer_ownership" : null;
  }
  if (path.startsWith("/admin/") && !ADMIN_READS.has(path)) {
    return `admin.${path.slice("/admin/".length)}`;
  }
  return null;
}

/**
 * Account and workspace writes an admin could otherwise make as the customer: connect their own
 * Google or GitHub, mint provider tokens, mail a link, edit the profile, end sessions, or change
 * workspaces and members. Reads and `/organization/set-active` (needed to view the customer's
 * workspace) stay open.
 */
const IMPERSONATION_BLOCKED = new Set([
  "/link-social",
  "/send-verification-email",
  "/get-access-token",
  "/refresh-token",
  "/update-user",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/organization/create",
  "/organization/update",
  "/organization/delete",
  "/organization/leave",
  "/organization/invite-member",
  "/organization/remove-member",
  "/organization/update-member-role",
  "/organization/accept-invitation",
  "/organization/reject-invitation",
  "/organization/cancel-invitation",
]);

/**
 * Endpoints refused for an impersonation session: factor changes (or an admin could enrol their
 * own authenticator on the customer's account) and IMPERSONATION_BLOCKED. Sign-in verification
 * and a signed-out resend have no session, so they are never blocked.
 */
export const isImpersonationBlocked = (path: string) =>
  path.startsWith("/two-factor/") ||
  path.startsWith("/passkey/") ||
  IMPERSONATION_BLOCKED.has(path);
