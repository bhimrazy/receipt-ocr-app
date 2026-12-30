import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginModelLoad,
  LOAD_MARKER_KEY,
  modelLoadRefusal,
  modelVersion,
  RETRY_AFTER_MS,
} from "@/lib/capture/model-load-guard";

const runtime = vi.hoisted(() => ({ file: "ort.aaaa.wasm" }));
vi.mock("@receipt-ocr/ocr-local", async (original) => ({
  ...(await original<typeof import("@receipt-ocr/ocr-local")>()),
  ortWasmUrl: () => new URL(`https://app.test/_next/static/media/${runtime.file}`),
}));

/** One origin's storage and locks, shared by every page a test opens. */
let stored: Map<string, string>;
let holders: { page: number; release: () => void }[];
let queue: { page: number; run: () => Promise<void> }[];
let page = 0;

function pump() {
  if (holders.length > 0) return;
  const next = queue.shift();
  if (!next) return;
  const held = { page: next.page, release: () => {} };
  held.release = () => {
    if (!holders.includes(held)) return;
    holders = [];
    pump();
  };
  holders.push(held);
  void next.run().finally(held.release);
}

/** Opens a page: its own document and window, the origin's storage and locks. */
function openPage() {
  const id = ++page;
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const window = new EventTarget();
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, run: () => Promise<void>) =>
        new Promise<void>((resolve, reject) => {
          queue.push({ page: id, run: () => run().then(resolve, reject) });
          pump();
        }),
    },
  });
  return {
    show(state: "visible" | "hidden") {
      document.visibilityState = state;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    leave: () => window.dispatchEvent(new Event("pagehide")),
    /** The browser ends the page: no events, and its locks are released. */
    die() {
      queue = queue.filter((q) => q.page !== id);
      for (const h of holders.filter((held) => held.page === id)) h.release();
    },
  };
}

const marker = () => stored.get(LOAD_MARKER_KEY) ?? null;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  stored = new Map();
  holders = [];
  queue = [];
  runtime.file = "ort.aaaa.wasm";
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function crashMidLoad() {
  const dying = openPage();
  await expect(beginModelLoad().granted).resolves.toBeNull();
  dying.die();
}

describe("beginModelLoad", () => {
  it("keeps the model off after a page died while loading it", async () => {
    await crashMidLoad();
    openPage();
    expect(modelLoadRefusal()).toBe("crashed");
    await expect(beginModelLoad().granted).resolves.toBe("crashed");
    // Still off on the visit after that.
    openPage();
    await expect(beginModelLoad().granted).resolves.toBe("crashed");
  });

  it("marks the load only while it runs, so a ready or failed model loads again next time", async () => {
    openPage();
    const load = beginModelLoad();
    await expect(load.granted).resolves.toBeNull();
    expect(marker()).not.toBeNull();
    load.end();
    await settle();
    expect(marker()).toBeNull();
    openPage();
    await expect(beginModelLoad().granted).resolves.toBeNull();
  });

  it("does not count leaving the page mid-load", async () => {
    const leaving = openPage();
    await beginModelLoad().granted;
    leaving.leave();
    leaving.die();
    openPage();
    await expect(beginModelLoad().granted).resolves.toBeNull();
  });

  it("does not count a page ended in the background, and marks again on return", async () => {
    const phone = openPage();
    const load = beginModelLoad();
    await load.granted;
    phone.show("hidden");
    expect(marker()).toBeNull();
    phone.show("visible");
    expect(marker()).not.toBeNull();
    load.end();
    await settle();
    phone.show("hidden");
    phone.show("visible");
    expect(marker()).toBeNull();
  });

  it("makes a second tab wait for the first one's load, not take it for a crash", async () => {
    openPage();
    const first = beginModelLoad();
    await first.granted;
    openPage();
    const answer = vi.fn();
    const second = beginModelLoad();
    void second.granted.then(answer);
    await settle();
    expect(answer).not.toHaveBeenCalled();
    first.end();
    await expect(second.granted).resolves.toBeNull();
    expect(marker()).not.toBeNull();
  });

  it("tells the waiting tab when the first one died", async () => {
    const dying = openPage();
    await beginModelLoad().granted;
    openPage();
    const second = beginModelLoad();
    dying.die();
    await expect(second.granted).resolves.toBe("crashed");
  });

  it("leaves no marker when it is ended before its turn", async () => {
    openPage();
    const first = beginModelLoad();
    await first.granted;
    const abandoned = beginModelLoad();
    abandoned.end();
    first.end();
    await settle();
    expect(marker()).toBeNull();
    expect(holders).toHaveLength(0);
  });

  it("tries again with a new model or runtime, and after the retry period", async () => {
    await crashMidLoad();
    openPage();
    const before = modelVersion();
    runtime.file = "ort.bbbb.wasm";
    expect(modelVersion()).not.toBe(before);
    expect(modelLoadRefusal()).toBeNull();
    runtime.file = "ort.aaaa.wasm";
    const now = Date.now();
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(now + RETRY_AFTER_MS - 60_000);
    expect(modelLoadRefusal()).toBe("crashed");
    clock.mockReturnValue(now + RETRY_AFTER_MS + 60_000);
    await expect(beginModelLoad().granted).resolves.toBeNull();
  });

  it("ignores a marker it cannot read", async () => {
    stored.set(LOAD_MARKER_KEY, "{");
    openPage();
    await expect(beginModelLoad().granted).resolves.toBeNull();
  });

  it("keeps the model off where a crash could not be remembered", async () => {
    openPage();
    const blocked = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: blocked, removeItem: blocked });
    await expect(beginModelLoad().granted).resolves.toBe("unsupported");
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(modelLoadRefusal()).toBe("unsupported");
    await expect(beginModelLoad().granted).resolves.toBe("unsupported");
    // No Web Locks, as on a page served over plain http.
    vi.stubGlobal("navigator", {});
    expect(modelLoadRefusal()).toBe("unsupported");
    await expect(beginModelLoad().granted).resolves.toBe("unsupported");
  });
});
