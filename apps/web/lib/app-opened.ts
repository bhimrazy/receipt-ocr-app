/**
 * Calls `record` when the app is on screen: at once, and again the first time it is looked at on
 * a later UTC day, because an installed app can stay open for days. A failed call (offline) is
 * tried again the next time the app comes back. Returns the cleanup.
 */
export function watchAppOpened({
  isHidden,
  onVisibilityChange,
  record,
  today,
}: {
  isHidden: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
  record: () => Promise<void>;
  /** The UTC day, `YYYY-MM-DD`. */
  today: () => string;
}): () => void {
  let recorded: string | null = null;
  const check = () => {
    const day = today();
    if (isHidden() || day === recorded) return;
    recorded = day;
    record().catch(() => {
      recorded = null;
    });
  };
  check();
  return onVisibilityChange(check);
}
