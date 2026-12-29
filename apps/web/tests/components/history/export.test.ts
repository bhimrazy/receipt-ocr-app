import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportMatching, exportSelected } from "@/components/history/api";
import { exportNotice, splitsOnSemicolon } from "@/components/history/export-notice";
import { OFFLINE_MESSAGE } from "@/lib/api-request";

const VIEW = { size: 25 } as const;
const link = { href: "", download: "", click: vi.fn() };
const fetch = vi.fn();

const csv = (headers: Record<string, string>) =>
  new Response("a,b\n", {
    headers: {
      "content-disposition": 'attachment; filename="receipts-2026-12-29.csv"',
      ...headers,
    },
  });

beforeEach(() => {
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("document", { createElement: () => link });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetch.mockReset();
  link.click.mockReset();
});

describe("saving an export", () => {
  it("reports the counts of the file it saved", async () => {
    fetch.mockResolvedValue(csv({ "x-export-rows": "3", "x-export-failed-left-out": "2" }));
    expect(await exportMatching({ q: "cafe" }, VIEW, "org-1")).toEqual({
      ok: true,
      data: { rows: 3, failedLeftOut: 2, truncated: false },
    });
    expect(fetch).toHaveBeenCalledWith("/api/receipts/export?q=cafe&org=org-1", undefined);
    expect(link.download).toBe("receipts-2026-12-29.csv");
    expect(link.click).toHaveBeenCalledOnce();
  });

  it("saves no file when nothing is in it", async () => {
    fetch.mockResolvedValue(csv({ "x-export-rows": "0", "x-export-failed-left-out": "2" }));
    expect(await exportMatching({}, VIEW)).toMatchObject({ ok: true, data: { rows: 0 } });
    expect(link.click).not.toHaveBeenCalled();
  });

  it("asks for failed scans only when the selection was made in the list of them", async () => {
    fetch.mockImplementation(async () => csv({ "x-export-rows": "1" }));
    await exportSelected("org-1", ["a"], undefined, {});
    await exportSelected("org-1", ["a"], undefined, { status: "failed" });
    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies).toEqual([
      { organizationId: "org-1", ids: ["a"] },
      { organizationId: "org-1", ids: ["a"], includeFailed: true },
    ]);
  });

  it("gives the server's reason for a refusal, and says when it can't be reached", async () => {
    fetch.mockResolvedValueOnce(Response.json({ error: "Too many exports." }, { status: 429 }));
    expect(await exportMatching({}, VIEW)).toEqual({ ok: false, error: "Too many exports." });
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await exportMatching({}, VIEW)).toEqual({ ok: false, error: OFFLINE_MESSAGE });
    expect(link.click).not.toHaveBeenCalled();
  });
});

describe("export notice", () => {
  const all = { rows: 3, failedLeftOut: 0, truncated: false };

  it("counts the rows in the file, and says which failed scans are not in it", () => {
    expect(exportNotice(all, "en-US")).toEqual({
      kind: "success",
      title: "Exported 3 receipts",
      description: undefined,
    });
    expect(exportNotice({ ...all, failedLeftOut: 2 }, "en-US").description).toBe(
      "2 receipts left out: they couldn't be scanned, so they have no data.",
    );
    expect(exportNotice({ ...all, rows: 0, failedLeftOut: 1 }, "de-DE")).toEqual({
      kind: "warning",
      title: "Nothing to export",
      description: "1 receipt left out: it couldn't be scanned, so it has no data.",
    });
  });

  it("warns when the file was cut short", () => {
    const notice = exportNotice({ ...all, rows: 5000, truncated: true }, "en-US");
    expect(notice).toMatchObject({ kind: "warning", title: "Exported 5,000 receipts" });
    expect(notice.description).toBe("Only the first 5,000 receipts that match are in the file.");
  });

  it("adds the Excel hint only where the comma is the decimal mark", () => {
    expect(["de-DE", "fr-FR", "pt-BR", "pl"].map(splitsOnSemicolon)).not.toContain(false);
    expect(["en-US", "en-GB", "ne-NP", "ja-JP", "hi-IN"].map(splitsOnSemicolon)).not.toContain(
      true,
    );
    expect(exportNotice(all, "de-DE").description).toContain("From Text/CSV");
  });
});
