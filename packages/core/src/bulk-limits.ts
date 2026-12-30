/** Most receipts one bulk delete removes: one short transaction. Also the most keys in one `storage.delete` job. */
export const MAX_BULK_DELETE = 1000;

/**
 * Deleting more than this many at once needs a recent "Confirm it's you". It is one page of the
 * list at its default size: ticking a page doesn't ask, and "Select all that match", offered only
 * past a page, does.
 */
export const CONFIRM_DELETE_OVER = 25;

/** Smaller deletes need the check once they add up to more than this many in a day (`delete-total.ts`). */
export const CONFIRM_DELETES_PER_DAY = 100;
