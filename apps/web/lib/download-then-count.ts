/** Saves the file, then counts it. The count is not awaited, and its failure is dropped. */
export function downloadThenCount(download: () => void, count: () => Promise<void>): void {
  download();
  Promise.resolve()
    .then(count)
    .catch(() => {});
}
