/** Query parameters that name rows of one workspace, or a page of its list. */
const WORKSPACE_PARAMS = ["group", "page"];

/**
 * Where to land after switching workspace from `pathname`. A receipt page belongs to the old
 * workspace (it would 404), so it goes to the list; elsewhere the path stays and the parameters
 * that point at the old workspace's rows are dropped.
 */
export function pathAfterWorkspaceSwitch(pathname: string, search = ""): string {
  if (/^\/app\/receipts\/(?!groups(?:\/|$))[^/]+/.test(pathname)) return "/app/receipts";
  const params = new URLSearchParams(search);
  for (const key of WORKSPACE_PARAMS) params.delete(key);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
