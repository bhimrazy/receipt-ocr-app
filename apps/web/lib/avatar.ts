/**
 * Where Google and GitHub serve profile pictures. Exact hosts, never `*.googleusercontent.com` or
 * `*.githubusercontent.com`: those also serve customers' own servers and files.
 */
const AVATAR_HOSTS = new Set([
  "lh3.googleusercontent.com",
  "lh4.googleusercontent.com",
  "lh5.googleusercontent.com",
  "lh6.googleusercontent.com",
  "avatars.githubusercontent.com",
]);

/**
 * The stored `user.image` if it comes from a sign-in provider we support, else null. A user can
 * store any URL, and whoever views the avatar (an admin too) would send that host a request.
 */
export function avatarUrl(image: string | null | undefined): string | null {
  if (!image) return null;
  try {
    const url = new URL(image);
    // `host` includes a non-default port, so only 443 passes.
    return url.protocol === "https:" && AVATAR_HOSTS.has(url.host) ? url.href : null;
  } catch {
    return null;
  }
}
