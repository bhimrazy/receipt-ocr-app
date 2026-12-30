import { describe, expect, it } from "vitest";
import {
  mayNudge,
  nearEnd,
  type NudgeStores,
  nudgeFor,
  nudgeStep,
  previewNudge,
  recordClosed,
  recordShown,
  REST_AFTER_CLOSE_MS,
  REST_AFTER_SHOW_MS,
} from "@/lib/support-nudge";

function memoryStores(): NudgeStores & { reload: () => NudgeStores } {
  const local = new Map<string, string>();
  const store = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  });
  const make = () => ({ local: store(local), session: store(new Map()) });
  // `reload` is a new visit: same localStorage, fresh sessionStorage.
  return { ...make(), reload: make };
}

const broken: NudgeStores = {
  local: {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  },
  session: {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  },
};

const now = Date.UTC(2026, 11, 22, 12);

describe("nudgeFor", () => {
  it("gives each public marketing page its line and topic", () => {
    expect(nudgeFor("/")).toEqual({
      question: "Questions before you start?",
      topic: "getting-started",
    });
    expect(nudgeFor("/pricing")).toEqual({
      question: "Questions about plans?",
      topic: "use-case",
    });
    for (const path of ["/use-cases", "/use-cases/freelancers/"]) {
      expect(nudgeFor(path)?.question).toBe("Not sure it fits your receipts?");
    }
    for (const path of ["/guides", "/guides/x/"]) {
      expect(nudgeFor(path)?.question).toBe("Stuck on a step?");
    }
  });

  it("stays off the app, admin, auth, legal and checkout pages", () => {
    for (const path of [
      "/app",
      "/app/receipts",
      "/app/receipts/3f0c",
      "/app/settings",
      "/admin",
      "/sign-in",
      "/sign-up",
      "/forgot-password",
      "/privacy",
      "/terms",
      "/refunds",
      "/cookies",
      "/pay",
      "/receipt-to-csv",
      "/pricing/extra",
      "/use-cases/a/b",
    ]) {
      expect(nudgeFor(path), path).toBeNull();
    }
  });
});

describe("visit and rest memory", () => {
  it("shows once per visit", () => {
    const stores = memoryStores();
    expect(mayNudge(stores, now)).toBe(true);
    recordShown(stores, now);
    expect(mayNudge(stores, now)).toBe(false);
  });

  it("rests a day after a note that left on its own", () => {
    const stores = memoryStores();
    recordShown(stores, now);
    const next = stores.reload();
    expect(mayNudge(next, now + REST_AFTER_SHOW_MS - 1)).toBe(false);
    expect(mayNudge(next, now + REST_AFTER_SHOW_MS)).toBe(true);
  });

  it("rests 7 days after a dismissal or an open, across visits", () => {
    const stores = memoryStores();
    recordClosed(stores, now);
    expect(mayNudge(stores, now)).toBe(false);
    const next = stores.reload();
    expect(mayNudge(next, now + 6 * 24 * 3600_000)).toBe(false);
    expect(mayNudge(next, now + REST_AFTER_CLOSE_MS)).toBe(true);
  });

  it("never shortens a longer rest", () => {
    const stores = memoryStores();
    recordClosed(stores, now);
    recordShown(stores, now + 1000);
    expect(mayNudge(stores.reload(), now + 2 * REST_AFTER_SHOW_MS)).toBe(false);
  });

  it("treats a garbled saved value as no rest", () => {
    const stores = memoryStores();
    stores.local.setItem("support-nudge-until", "soon");
    expect(mayNudge(stores, now)).toBe(true);
    recordClosed(stores, now);
    expect(mayNudge(stores.reload(), now + REST_AFTER_CLOSE_MS - 1)).toBe(false);
  });

  it("stays quiet when site data is blocked", () => {
    expect(mayNudge(null, now)).toBe(false);
    expect(mayNudge(broken, now)).toBe(false);
    expect(() => recordClosed(broken, now)).not.toThrow();
  });
});

describe("previewNudge", () => {
  it("works off the production host only", () => {
    expect(previewNudge({ hostname: "localhost", search: "?nudge" })).toBe(true);
    expect(previewNudge({ hostname: "localhost", search: "?nudge=1&x=2" })).toBe(true);
    expect(previewNudge({ hostname: "localhost", search: "" })).toBe(false);
    expect(previewNudge({ hostname: "receipt-ocr.bhimraj.com.np", search: "?nudge" })).toBe(false);
  });
});

describe("nearEnd", () => {
  it("fires at 85% of a page with room to scroll", () => {
    // 3000 tall, 800 window: 2200 to scroll.
    expect(nearEnd(1869, 3000, 800)).toBe(false);
    expect(nearEnd(1870, 3000, 800)).toBe(true);
  });

  it("ignores a page barely taller than the window", () => {
    expect(nearEnd(390, 1200, 800)).toBe(false);
  });
});

describe("nudgeStep", () => {
  const due = { preview: false, allowed: true, visible: true, busy: false, crowded: false };

  it("shows when the visit allows it and nothing is in the way", () => {
    expect(nudgeStep(due)).toBe("show");
  });

  it("stops for good once the visit's note is used up or rested", () => {
    expect(nudgeStep({ ...due, allowed: false })).toBe("stop");
  });

  it("waits for a background tab to come back", () => {
    expect(nudgeStep({ ...due, visible: false })).toBe("wait");
  });

  it("tries again later while typing, the panel or menu is open, the launcher is hidden or the bottom is held", () => {
    expect(nudgeStep({ ...due, busy: true })).toBe("retry");
    expect(nudgeStep({ ...due, crowded: true })).toBe("retry");
  });

  it("previews regardless of memory and crowding, but not over a hidden launcher", () => {
    const preview = { ...due, preview: true, allowed: false, crowded: true };
    expect(nudgeStep(preview)).toBe("show");
    expect(nudgeStep({ ...preview, busy: true })).toBe("retry");
  });
});
