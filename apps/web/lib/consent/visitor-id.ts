import { LINKED_VISITS_COOKIE } from "./config";

/** Whether an account created here took this browser's visits; true once per sign-up. */
export function takeLinkedMark(): boolean {
  const marked = document.cookie.split("; ").includes(`${LINKED_VISITS_COOKIE}=1`);
  if (marked) document.cookie = `${LINKED_VISITS_COOKIE}=; Path=/; Max-Age=0`;
  return marked;
}

/**
 * Deletes the visitor ID and everything else PostHog keeps in the browser. Works without the
 * library, which isn't on the page after a withdrawal in the app. Only this project's names: a
 * site sharing the parent domain can have PostHog cookies that are visible here.
 */
export function deleteVisitorId(projectKey: string) {
  takeLinkedMark();
  const prefix = `ph_${projectKey}_`;
  for (const part of document.cookie.split("; ")) {
    const name = part.split("=")[0]!;
    if (name.startsWith(prefix)) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[kind];
      for (const key of Object.keys(storage)) {
        if (key.startsWith(prefix)) storage.removeItem(key);
      }
    } catch {
      // Storage is blocked, so nothing was kept there.
    }
  }
}
