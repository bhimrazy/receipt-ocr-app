import { notify } from "@receipt-ocr/ui/components/toast";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportMatching, exportSelected } from "@/components/history/api";
import { exportNotice, notifyExport, splitsOnSemicolon } from "@/components/history/export-notice";
import { OFFLINE_MESSAGE } from "@/lib/api-request";

const VIEW = { size: 25 } as const;
const link = { href: "", download: "", click: vi.fn() };
const fetch = vi.fn();

const csv = (headers: Record<string, string>) =>
  new Response("a,b\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="receipts-2026-12-29.csv"',
      ...headers,
    },
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("document", { createElement: () => link });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetch.mockReset();
  link.click.mockReset();
});

describe("saving an export", () => {
  it("reports the counts of the file it saved", async () => {
    fetch.mockResolvedValue(csv({ "x-export-rows": "3", "x-export-left-out": "2" }));
    expect(await exportMatching({ q: "cafe" }, VIEW, "org-1")).toEqual({
      ok: true,
      data: { rows: 3, leftOut: 2, truncated: false },
    });
    expect(fetch.mock.lastCall![0]).toBe("/api/receipts/export?q=cafe&org=org-1");
    expect(link.download).toBe("receipts-2026-12-29.csv");
    expect(link.click).toHaveBeenCalledOnce();
  });

  it("keeps the file readable for a minute after the click, for a slow save", async () => {
    fetch.mockResolvedValue(csv({ "x-export-rows": "1" }));
    await exportMatching({}, VIEW);
    vi.advanceTimersByTime(59_000);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("saves no file when nothing is in it", async () => {
    fetch.mockResolvedValue(csv({ "x-export-rows": "0", "x-export-left-out": "2" }));
    expect(await exportMatching({}, VIEW)).toMatchObject({ ok: true, data: { rows: 0 } });
    expect(link.click).not.toHaveBeenCalled();
  });

  it("gives up on a stalled connection after 60 seconds", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    fetch.mockImplementation(
      (_url, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    const pending = exportMatching({}, VIEW);
    expect(timeout).toHaveBeenCalledWith(60_000);
    limit.abort();
    expect(await pending).toEqual({ ok: false, error: "The export took too long. Try again." });
  });

  it("treats a 200 that isn't an export as an error, not as nothing to export", async () => {
    const failed = { ok: false, error: "The export didn't finish. Try again." };
    fetch.mockResolvedValueOnce(csv({}));
    expect(await exportMatching({}, VIEW)).toEqual(failed);
    fetch.mockResolvedValueOnce(csv({ "x-export-rows": "3", "content-type": "text/html" }));
    expect(await exportMatching({}, VIEW)).toEqual(failed);
    expect(link.click).not.toHaveBeenCalled();
  });

  it("asks for receipts with no data only when the selection was made in a list of them", async () => {
    fetch.mockImplementation(async () => csv({ "x-export-rows": "1" }));
    for (const filters of [{}, { status: "failed" }, { status: "processing" }] as const) {
      await exportSelected("org-1", ["a"], undefined, filters);
    }
    const selection = { organizationId: "org-1", ids: ["a"] };
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
      selection,
      { ...selection, includeUnread: true },
      { ...selection, includeUnread: true },
    ]);
  });

  it("says why a request failed: refused, signed out or offline", async () => {
    fetch.mockResolvedValueOnce(Response.json({ error: "Too many exports." }, { status: 429 }));
    expect(await exportMatching({}, VIEW)).toEqual({ ok: false, error: "Too many exports." });
    fetch.mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }));
    expect(await exportMatching({}, VIEW)).toEqual({
      ok: false,
      error: "Your session ended. Sign in again.",
    });
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await exportMatching({}, VIEW)).toEqual({ ok: false, error: OFFLINE_MESSAGE });
    expect(link.click).not.toHaveBeenCalled();
  });
});

describe("export notice", () => {
  const all = { rows: 3, leftOut: 0, truncated: false };

  it("counts the rows in the file, and what is not in it", () => {
    expect(exportNotice(all, false)).toEqual({
      kind: "success",
      title: "Exported 3 receipts",
      description: undefined,
    });
    expect(exportNotice({ ...all, leftOut: 2 }, false).description).toBe(
      "2 receipts left out: still being scanned, or couldn't be scanned.",
    );
    expect(exportNotice({ ...all, rows: 0, leftOut: 1 }, false)).toEqual({
      kind: "warning",
      title: "Nothing to export",
      description: "1 receipt left out: still being scanned, or couldn't be scanned.",
    });
  });

  it("warns when the file was cut short", () => {
    const notice = exportNotice({ ...all, rows: 5000, truncated: true }, false);
    expect(notice).toMatchObject({ kind: "warning", title: "Exported 5,000 receipts" });
    expect(notice.description).toBe("Only the first 5,000 receipts that match are in the file.");
  });
});

describe("Excel tip", () => {
  const browser = (language: string, touch = false) => {
    const kept = new Map<string, string>();
    vi.stubGlobal("navigator", { language });
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: touch }),
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      },
    });
  };
  const description = () => {
    const success = vi.spyOn(notify, "success").mockReturnValue("");
    notifyExport({ ok: true, data: { rows: 3, leftOut: 0, truncated: false } });
    return success.mock.lastCall![1]?.description;
  };

  it("shows once per browser where the comma is the decimal mark", () => {
    browser("de-DE");
    expect(description()).toContain("From Text/CSV");
    expect(description()).toBeUndefined();
  });

  it("stays away on phones, and where Excel splits on a comma", () => {
    browser("de-DE", true);
    expect(description()).toBeUndefined();
    browser("en-US");
    expect(description()).toBeUndefined();
    expect(["de-DE", "fr-FR", "pt-BR", "pl"].map(splitsOnSemicolon)).not.toContain(false);
    expect(["en-US", "en-GB", "ne-NP", "ja-JP", "hi-IN"].map(splitsOnSemicolon)).not.toContain(
      true,
    );
  });
});
