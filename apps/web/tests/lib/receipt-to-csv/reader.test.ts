import { describe, expect, it, vi } from "vitest";
import { LocalOcrError } from "@/lib/ocr-local/client";
import { dropReader, startReader, WARM_TIMEOUT_MS } from "@/lib/receipt-to-csv/reader";

function fakeClient() {
  const ocr = { init: vi.fn(async () => undefined), dispose: vi.fn(), read: vi.fn() };
  const createLocalOcr = vi.fn(() => ocr);
  let resolve!: () => void;
  const imported = new Promise<void>((r) => (resolve = r));
  const load = async () => {
    await imported;
    return { createLocalOcr, LocalOcrError } as never;
  };
  return { ocr, createLocalOcr, load, finishImport: resolve };
}

describe("startReader", () => {
  it("loads the client, starts the worker and gives reads 30 s on a warm reader", async () => {
    const client = fakeClient();
    const entry = startReader(() => undefined, client.load);
    client.finishImport();
    await expect(entry.ready).resolves.toBe(client.ocr);
    expect(entry.loaded).toBe(true);
    expect(client.ocr.init).toHaveBeenCalledOnce();
    expect(client.createLocalOcr).toHaveBeenCalledWith(
      expect.objectContaining({ warmTimeoutMs: WARM_TIMEOUT_MS }),
    );
    expect(WARM_TIMEOUT_MS).toBe(30_000);
  });

  it("starts no download when cancelled before the client module arrives", async () => {
    const client = fakeClient();
    const entry = startReader(() => undefined, client.load);
    dropReader(entry);
    client.finishImport();
    await expect(entry.ready).rejects.toMatchObject({ kind: "disposed" });
    expect(client.ocr.init).not.toHaveBeenCalled();
    expect(client.ocr.dispose).toHaveBeenCalledOnce();
    expect(entry.loaded).toBe(false);
  });

  it("passes download progress on with the reader it belongs to", async () => {
    const client = fakeClient();
    const onProgress = vi.fn();
    const entry = startReader(onProgress, client.load);
    client.finishImport();
    await entry.ready;
    const [[options]] = client.createLocalOcr.mock.calls as unknown as [
      [{ onProgress: (loaded: number, total: number) => void }],
    ];
    options.onProgress(5, 10);
    expect(onProgress).toHaveBeenCalledWith(entry, 5, 10);
  });
});
