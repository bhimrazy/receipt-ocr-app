import { DEFAULT_REDIRECT, safeRedirect } from "./redirect";

/** The signed-in app, or one invitation. Plain characters only: a `%` could decode to another path. */
const RETURN_PATH = /^\/(?:app(?:\/[\w-]+)*|accept-invitation\/[\w-]+)\/?$/;

const parse = (path: string) => new URL(path, "http://local.invalid");
const pathOf = (value: unknown) => safeRedirect(typeof value === "string" ? value : undefined);

/**
 * The page a confirmed address opens: the one asked for, directly or in /sign-in's `redirect`, when
 * it is in the app or an invitation, otherwise the app's start page.
 */
export function confirmationPage(value: unknown): string {
  const asked = pathOf(value);
  const url = parse(asked);
  const page = url.pathname === "/sign-in" ? pathOf(url.searchParams.get("redirect")) : asked;
  return RETURN_PATH.test(parse(page).pathname) ? page : DEFAULT_REDIRECT;
}

/**
 * The `callbackURL` a confirmation link goes through: /sign-in, which sends a signed-in user on and
 * explains a link that failed (`link=1`), or the page itself.
 */
export function confirmationCallback(value: unknown): string {
  const page = confirmationPage(value);
  const url = parse(pathOf(value));
  if (url.pathname !== "/sign-in") return page;
  const params = new URLSearchParams();
  if (url.searchParams.has("link")) params.set("link", "1");
  if (page !== DEFAULT_REDIRECT) params.set("redirect", page);
  return params.size > 0 ? `/sign-in?${params.toString()}` : "/sign-in";
}
