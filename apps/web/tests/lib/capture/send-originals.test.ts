import { afterEach, describe, expect, it, vi } from "vitest";
import { FULL_QUAD } from "@/lib/capture/edit-state";
import { createOriginalSender, savesData, type OriginalToSend } from "@/lib/capture/send-originals";

const original = (receiptId: string): OriginalToSend => ({
  receiptId,
  photo: { blob: new Blob([receiptId]), corners: FULL_QUAD, rotation: 90, filter: "original" },
});
const encoded = new File(["jpeg"], "original.jpg", { type: "image/jpeg" });

/** A sender whose steps are logged in order; `failing` receipts ask for another try every time. */
function sender({
  failing = [],
  unreadable = [],
  skip = false,
}: { failing?: string[]; unreadable?: string[]; skip?: boolean } = {}) {
  const log: string[] = [];
  const created = createOriginalSender({
    skip: () => skip,
    idle: async () => {},
    wait: async (ms) => void log.push(`wait ${ms}`),
    encodePhoto: async ({ blob }) => {
      const id = await blob.text();
      log.push(`encode ${id}`);
      if (unreadable.includes(id)) throw new Error("can't decode");
      return encoded;
    },
    send: async ({ receiptId }, file) => {
      expect(file).toBe(encoded);
      log.push(`send ${receiptId}`);
      return failing.includes(receiptId);
    },
  });
  return { ...created, log };
}

afterEach(() => vi.unstubAllGlobals());

describe("sending original photos", () => {
  it("waits for flush, then encodes and sends one at a time", async () => {
    const { add, flush, log } = sender();
    add(original("a"));
    add(original("b"));
    expect(log).toEqual([]);
    await flush();
    expect(log).toEqual(["encode a", "send a", "encode b", "send b"]);
    await flush();
    expect(log).toHaveLength(4);
  });

  it("takes on what is flushed while it is sending, still one at a time", async () => {
    const { add, flush, log } = sender();
    add(original("a"));
    const first = flush();
    add(original("b"));
    await flush();
    await first;
    expect(log).toEqual(["encode a", "send a", "encode b", "send b"]);
  });

  it("retries once, then drops it and goes on, without throwing", async () => {
    const { add, flush, log } = sender({ failing: ["a"], unreadable: ["b"] });
    for (const id of ["a", "b", "c"]) add(original(id));
    await expect(flush()).resolves.toBeUndefined();
    expect(log).toEqual([
      "encode a",
      "send a",
      "wait 5000",
      "send a",
      "encode b",
      "encode c",
      "send c",
    ]);
  });

  it("sends nothing when the browser asks to save data", async () => {
    const { add, flush, log } = sender({ skip: true });
    add(original("a"));
    await flush();
    expect(log).toEqual([]);
  });

  it("reads both of the browser's signs of saving data", () => {
    const browser = (saveData: boolean | undefined, reduced: boolean) => {
      vi.stubGlobal("navigator", saveData === undefined ? {} : { connection: { saveData } });
      vi.stubGlobal("window", { matchMedia: () => ({ matches: reduced }) });
    };
    browser(true, false);
    expect(savesData()).toBe(true);
    browser(undefined, true);
    expect(savesData()).toBe(true);
    browser(undefined, false);
    expect(savesData()).toBe(false);
  });
});

describe("the request", () => {
  const post = async (answer: () => Promise<Response>) => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(answer);
    vi.stubGlobal("fetch", fetch);
    const { add, flush } = createOriginalSender({
      skip: () => false,
      idle: async () => {},
      wait: async () => {},
      encodePhoto: async () => encoded,
    });
    add({ ...original("r1"), organizationId: "o1" });
    await flush();
    return fetch.mock.calls;
  };

  it("carries the photo, the edit and the workspace, at low priority", async () => {
    const calls = await post(async () => new Response(null, { status: 201 }));
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe("/api/receipts/r1/original");
    expect(init).toMatchObject({ method: "POST", priority: "low" });
    expect(Object.values(init.headers ?? {})).toEqual(["o1"]);
    const form = init.body as FormData;
    expect((form.get("file") as File).type).toBe("image/jpeg");
    expect(JSON.parse(form.get("edit") as string)).toEqual({
      corners: FULL_QUAD,
      rotation: 90,
      filter: "original",
    });
  });

  it("is repeated after no answer or a server error, never after a refusal", async () => {
    expect(await post(() => Promise.reject(new TypeError("offline")))).toHaveLength(2);
    expect(await post(async () => new Response(null, { status: 503 }))).toHaveLength(2);
    for (const status of [204, 403, 429]) {
      expect(await post(async () => new Response(null, { status }))).toHaveLength(1);
    }
  });
});
