/** How long a session lasts, and how old it is when it may be renewed for that long again. */
export const SESSION_SECONDS = 60 * 60 * 24 * 7;
export const SESSION_RENEW_AFTER_SECONDS = 60 * 60 * 24;

const RENEW_EVERY_MS = SESSION_RENEW_AFTER_SECONDS * 1000;
const RETRY_MS = 60 * 60 * 1000;

/**
 * Milliseconds until the session may be renewed, or null when it never is: an admin's
 * impersonation, or "don't remember me", where Better Auth's answer has no `needsRefresh`.
 */
export function renewalDueIn(
  session: {
    session: { expiresAt: Date; impersonatedBy?: string | null };
    needsRefresh?: boolean;
  },
  now = Date.now(),
): number | null {
  if (session.needsRefresh === undefined || session.session.impersonatedBy) return null;
  const renewedAt = session.session.expiresAt.getTime() - SESSION_SECONDS * 1000;
  return Math.max(0, renewedAt + RENEW_EVERY_MS - now);
}

/**
 * Calls `renew` once it is due and the page is on screen, then once a day for as long as the page
 * stays open. A failed call is tried again after an hour. Returns the cleanup.
 */
export function watchRenewal({
  dueInMs,
  isHidden,
  onVisibilityChange,
  renew,
}: {
  dueInMs: number;
  isHidden: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
  renew: () => Promise<void>;
}): () => void {
  let dueAt = Date.now() + dueInMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let renewing = false;
  let stopped = false;
  const check = () => {
    clearTimeout(timer);
    if (stopped || renewing || isHidden()) return;
    const wait = dueAt - Date.now();
    if (wait > 0) {
      timer = setTimeout(check, wait);
      return;
    }
    renewing = true;
    renew()
      .then(
        () => RENEW_EVERY_MS,
        () => RETRY_MS,
      )
      .then((next) => {
        renewing = false;
        dueAt = Date.now() + next;
        check();
      });
  };
  check();
  const unsubscribe = onVisibilityChange(check);
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  };
}
