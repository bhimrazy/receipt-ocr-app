import { APIError } from "better-auth/api";

/** Admin plugin endpoints that only read; they stay open over HTTP behind the admin second-factor gate. */
const ADMIN_HTTP_READS = new Set([
  "/admin/list-users",
  "/admin/list-user-sessions",
  "/admin/get-user",
  "/admin/has-permission",
]);

export const ADMIN_PANEL_ONLY = "ADMIN_PANEL_ONLY";

/**
 * Every other admin plugin endpoint is reachable only through the panel's server actions
 * (app/admin/actions.ts, lib/impersonation-actions.ts), which require a reason, write
 * admin_audit_log and run prepareUserDeletion. Better Auth's router hands the hook the incoming
 * `request`; an in-process `auth.api.*` call given only `headers` has none. A new or unknown
 * admin endpoint is refused by default.
 */
export function refuseAdminWriteOverHttp(ctx: { path?: string; request?: Request }) {
  if (!ctx.path?.startsWith("/admin/") || ADMIN_HTTP_READS.has(ctx.path)) return;
  if (ctx.request === undefined) return;
  throw new APIError("FORBIDDEN", {
    code: ADMIN_PANEL_ONLY,
    message: "Use the admin panel for this.",
  });
}
