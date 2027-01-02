/**
 * Read-only endpoints every page and the client poll hit. Only these are
 * routine (sampled when fast and successful); OAuth callbacks, email
 * verification and password resets answer GETs with redirects that can hide a
 * failure, so they are always logged. The daily session renewal is the one routine POST.
 */
const ROUTINE_READS = new Set([
  "get-session",
  "list-sessions",
  "list-accounts",
  "organization/list",
  "organization/get-full-organization",
  "organization/get-active-member",
  "organization/list-members",
  "organization/list-invitations",
]);

/** Whether this auth request is routine, for `withRequestEvent`. */
export function isRoutineAuthRequest(request: Request): boolean {
  const endpoint = new URL(request.url).pathname.replace(/^\/api\/auth\//, "").replace(/\/$/, "");
  if (request.method === "POST") return endpoint === "get-session";
  return request.method === "GET" && ROUTINE_READS.has(endpoint);
}
