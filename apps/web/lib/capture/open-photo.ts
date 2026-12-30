/**
 * Decodes a photo, then works out the edit it starts on, which may wait for the corner model.
 * Resolves null if `cancelled()` became true during either step (another photo was opened, or
 * the sheet closed); the bitmap is closed here then, and also when working out the edit throws.
 * `decoded` runs as soon as the bitmap is ready, so the photo can show while its edit is worked out.
 */
export async function openPhoto<B extends { close(): void }, E>(
  load: () => Promise<B>,
  start: (bitmap: B) => E | Promise<E>,
  cancelled: () => boolean,
  decoded?: (bitmap: B) => void,
): Promise<{ bitmap: B; edit: E } | null> {
  const bitmap = await load();
  if (cancelled()) {
    bitmap.close();
    return null;
  }
  decoded?.(bitmap);
  let edit: E;
  try {
    edit = await start(bitmap);
  } catch (error) {
    bitmap.close();
    throw error;
  }
  if (cancelled()) {
    bitmap.close();
    return null;
  }
  return { bitmap, edit };
}
