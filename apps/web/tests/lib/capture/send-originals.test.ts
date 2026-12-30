import { afterEach, describe, expect, it, vi } from "vitest";
import { FULL_QUAD } from "@/lib/capture/edit-state";
import { createOriginalQueue, type OriginalToSend } from "@/lib/capture/original-queue";
import { encodeOriginal, postOriginal, SEND_TIMEOUT_MS } from "@/lib/capture/send-originals";

const encoded = new File(["jpeg"], "original.jpg", { type: "image/jpeg" });
const original = (receiptId: string): OriginalToSend => ({
  receiptId,
  organizationId: "o1",
  photo: {
    blob: new Blob(["photo"]),
    edit: { corners: FULL_QUAD, rotation: 90, filter: "bw", cropSource: "none", seen: false },
  },
});
const stubFetch = (answer: (url: string, init: RequestInit) => Promise<Response>) => {
  const fetch = vi.fn(answer);
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sending one original", () => {
  it("carries the photo, the edit and the workspace, at low priority", async () => {
    const fetch = stubFetch(async () => new Response(null, { status: 201 }));
    expect(await postOriginal(original("r1"), encoded)).toBe(false);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("/api/receipts/r1/original");
    expect(init).toMatchObject({ method: "POST", priority: "low" });
    expect(Object.values(init.headers ?? {})).toEqual(["o1"]);
    const form = init.body as FormData;
    expect((form.get("file") as File).type).toBe("image/jpeg");
    expect(JSON.parse(form.get("edit") as string)).toEqual(original("r1").photo.edit);
  });

  it("is worth another try after no answer or a server error, never after a refusal", async () => {
    stubFetch(() => Promise.reject(new TypeError("offline")));
    expect(await postOriginal(original("r1"), encoded)).toBe(true);
    for (const [status, again] of [
      [503, true],
      [204, false],
      [403, false],
      [429, false],
    ] as const) {
      stubFetch(async () => new Response(null, { status }));
      expect(await postOriginal(original("r1"), encoded), String(status)).toBe(again);
    }
  });

  it("gives up on a request that hangs, as its one retry, and goes on to the next photo", async () => {
    const limits: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      const limit = new AbortController();
      limits.push(limit);
      return limit.signal;
    });
    const fetch = stubFetch((url, { signal }) =>
      url.includes("hangs")
        ? new Promise((_, reject) =>
            signal!.addEventListener("abort", () => reject(signal!.reason)),
          )
        : Promise.resolve(new Response(null, { status: 201 })),
    );
    const queue = createOriginalQueue({
      load: async () => ({ encodeOriginal: async () => encoded, postOriginal }),
      idle: async () => {},
      wait: async () => {},
      skip: () => false,
    });
    const sent = () => fetch.mock.calls.map(([url]) => url.split("/")[3]);
    queue.add(original("hangs"));
    queue.add(original("next"));
    await vi.waitFor(() => expect(sent()).toEqual(["hangs"]));
    limits.at(-1)!.abort();
    await vi.waitFor(() => expect(sent()).toEqual(["hangs", "next", "hangs"]));
    limits.at(-1)!.abort();
    queue.add(original("last"));
    await vi.waitFor(() => expect(sent()).toEqual(["hangs", "next", "hangs", "last"]));
    expect(timeout).toHaveBeenCalledWith(SEND_TIMEOUT_MS);
  });

  it("doesn't decode a photo whose size it can't read first", async () => {
    const decode = vi.fn();
    vi.stubGlobal("createImageBitmap", decode);
    await expect(encodeOriginal(original("r1").photo)).rejects.toThrow("photo size unknown");
    expect(decode).not.toHaveBeenCalled();
  });
});
