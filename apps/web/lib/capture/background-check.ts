/** Something that holds pixel memory until closed, like an `ImageBitmap`. */
type Closable = { close: () => void };

/**
 * Whether the other photos may be checked now: the shown photo is checked, no upload is being
 * prepared and the sheet is not hidden behind the camera.
 */
export const backgroundAllowed = ({
  shownChecked,
  working,
  hidden,
}: {
  shownChecked: boolean;
  working: string | null;
  hidden: boolean;
}) => shownChecked && working === null && !hidden;

/**
 * Checks photos one after another while the user looks at another one. Each photo is decoded
 * small, checked and closed before the next is started, so at most one extra bitmap exists. The
 * decode and the check each wait for an idle moment first. The returned function stops the run:
 * nothing more is decoded or checked, and a bitmap that arrives after it is closed unused.
 */
export function startBackgroundChecks<P extends { id: string }, B extends Closable>({
  photos,
  skipId,
  hasCheck,
  whenIdle,
  load,
  check,
}: {
  photos: readonly P[];
  /** The photo on screen, which the foreground check handles. */
  skipId?: string;
  hasCheck: (id: string) => boolean;
  /** Runs the task at an idle moment; returns how to cancel it. */
  whenIdle: (task: () => void) => () => void;
  /** Decodes a small copy; a throw leaves that photo unchecked. */
  load: (photo: P) => Promise<B>;
  /** Checks one photo's bitmap and stores the result; a throw leaves that photo unchecked. */
  check: (photo: P, bitmap: B) => unknown;
}): () => void {
  let cancelled = false;
  let cancelIdle = () => {};
  let wake = () => {};
  const idle = () =>
    new Promise<void>((resolve) => {
      if (cancelled) return resolve();
      wake = resolve;
      cancelIdle = whenIdle(resolve);
    });
  void (async () => {
    for (const photo of photos) {
      if (photo.id === skipId) continue;
      await idle();
      if (cancelled) return;
      if (hasCheck(photo.id)) continue;
      let bitmap: B | null = null;
      try {
        bitmap = await load(photo);
        await idle();
        if (cancelled || hasCheck(photo.id)) continue;
        await check(photo, bitmap);
      } catch {
        // No check for this photo: it simply gets no mark.
      } finally {
        bitmap?.close();
      }
      if (cancelled) return;
    }
  })();
  return () => {
    cancelled = true;
    cancelIdle();
    // Lets a run that is waiting finish, so it closes the bitmap it holds.
    wake();
  };
}
