import { afterEach, describe, expect, it, vi } from "vitest";
import { FULL_QUAD } from "@/lib/capture/edit-state";
import { createOriginalQueue, savesData, type OriginalToSend } from "@/lib/capture/original-queue";

const original = (receiptId: string): OriginalToSend => ({
  receiptId,
  photo: {
    blob: new Blob([receiptId]),
    edit: { corners: FULL_QUAD, rotation: 90, filter: "original", cropSource: "none", seen: true },
  },
});
const encoded = new File(["jpeg"], "original.jpg", { type: "image/jpeg" });

/** Lets everything that can run now, run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A queue whose steps are logged in order. `failing` receipts ask for another try every time;
 * `during` runs while a receipt is being sent.
 */
function queue({
  failing = [],
  unreadable = [],
  skip = false,
  during = () => {},
}: {
  failing?: string[];
  unreadable?: string[];
  skip?: boolean;
  during?: (receiptId: string) => void | Promise<void>;
} = {}) {
  const log: string[] = [];
  const load = vi.fn(async () => ({
    encodeOriginal: async ({ blob }: OriginalToSend["photo"]) => {
      const id = await blob.text();
      log.push(`encode ${id}`);
      if (unreadable.includes(id)) throw new Error("can't decode");
      return encoded;
    },
    postOriginal: async ({ receiptId }: OriginalToSend, file: File) => {
      expect(file).toBe(encoded);
      log.push(`send ${receiptId}`);
      await during(receiptId);
      return failing.includes(receiptId);
    },
  }));
  const created = createOriginalQueue({
    load,
    skip: () => skip,
    idle: async () => {},
    wait: async (ms) => void log.push(`wait ${ms}`),
  });
  return { ...created, load, log };
}

afterEach(() => vi.unstubAllGlobals());

describe("sending original photos", () => {
  it("waits until nothing else is going on, then encodes and sends one at a time", async () => {
    const { add, setBusy, load, log } = queue();
    setBusy(true);
    add(original("a"));
    add(original("b"));
    await settle();
    expect(log).toEqual([]);
    expect(load).not.toHaveBeenCalled();
    setBusy(false);
    await settle();
    expect(log).toEqual(["encode a", "send a", "encode b", "send b"]);
  });

  it("gives way to a batch that starts while it is sending, and goes on after it", async () => {
    const { add, setBusy, log } = queue({
      during: (id) => (id === "a" ? setBusy(true) : undefined),
    });
    add(original("a"));
    add(original("b"));
    await settle();
    expect(log).toEqual(["encode a", "send a"]);
    add(original("c"));
    await settle();
    expect(log).toHaveLength(2);
    setBusy(false);
    await settle();
    expect(log.slice(2)).toEqual(["encode b", "send b", "encode c", "send c"]);
  });

  it("retries once, then drops it and goes on; a retry gives way too", async () => {
    const { add, log } = queue({ failing: ["a"], unreadable: ["b"] });
    for (const id of ["a", "b", "c"]) add(original(id));
    await settle();
    expect(log).toEqual([
      ...["encode a", "send a", "wait 5000", "encode b", "encode c", "send c"],
      ...["encode a", "send a"],
    ]);

    const held = queue({ failing: ["a"], during: () => held.setBusy(true) });
    held.add(original("a"));
    await settle();
    expect(held.log).toEqual(["encode a", "send a", "wait 5000"]);
  });

  it("drops a photo whose sending code can't be loaded, and tries again for the next", async () => {
    const { add, load, log } = queue();
    load.mockRejectedValueOnce(new Error("the chunk didn't load"));
    add(original("a"));
    add(original("b"));
    await settle();
    expect(log).toEqual(["encode b", "send b"]);
  });

  it("sends nothing when the browser asks to save data", async () => {
    const { add, load } = queue({ skip: true });
    add(original("a"));
    await settle();
    expect(load).not.toHaveBeenCalled();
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
