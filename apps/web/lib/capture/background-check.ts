/** Something that holds pixel memory until closed, like an `ImageBitmap`. */
type Closable = { close: () => void };

/**
 * Checks photos one after another while the user looks at another one. Each photo is decoded
 * small, checked and closed before the next is started, so at most one extra bitmap exists. Each
 * step waits for an idle moment first. The returned function stops the run: nothing more is
 * decoded, and a bitmap that arrives after it is closed unused.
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
  load: (photo: P) => Promise<B>;
  /** Checks one photo's bitmap and stores the result; a throw leaves that photo unchecked. */
  check: (photo: P, bitmap: B) => void;
}): () => void {
  let cancelled = false;
  let cancelIdle = () => {};
  const idle = () =>
    new Promise<void>((resolve) => {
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
        if (cancelled) return;
        check(photo, bitmap);
      } catch {
        // No check for this photo: it simply gets no mark.
      } finally {
        bitmap?.close();
      }
    }
  })();
  return () => {
    cancelled = true;
    cancelIdle();
  };
}
