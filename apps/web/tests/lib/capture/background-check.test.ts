import { describe, expect, it } from "vitest";
import { backgroundAllowed, startBackgroundChecks } from "@/lib/capture/background-check";

type Photo = { id: string };
const photos: Photo[] = [{ id: "a" }, { id: "b" }, { id: "c" }];

/** An idle scheduler the test steps by hand, and a bitmap that records when it is open. */
function rig() {
  const idle: (() => void)[] = [];
  let open = 0;
  let maxOpen = 0;
  const closed: string[] = [];
  const events: string[] = [];
  return {
    idle,
    closed,
    events,
    get maxOpen() {
      return maxOpen;
    },
    get open() {
      return open;
    },
    whenIdle: (task: () => void) => {
      idle.push(task);
      return () => {
        idle.splice(idle.indexOf(task), 1);
      };
    },
    load: async (photo: Photo) => {
      open++;
      maxOpen = Math.max(maxOpen, open);
      events.push(`load ${photo.id}`);
      return {
        close: () => {
          open--;
          closed.push(photo.id);
        },
      };
    },
    /** Runs the next idle task and lets the awaiting code run to its next wait. */
    async step() {
      idle.shift()?.();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    },
  };
}

describe("startBackgroundChecks", () => {
  it("decodes and checks one photo at a time, each in idle time, closing before the next", async () => {
    const r = rig();
    const checked: string[] = [];
    startBackgroundChecks({
      photos,
      hasCheck: () => false,
      whenIdle: r.whenIdle,
      load: r.load,
      check: (photo) => {
        expect(r.open).toBe(1);
        checked.push(photo.id);
      },
    });
    expect(r.events).toEqual([]);
    // Idle before the decode, and idle again before the check.
    await r.step();
    expect(r.events).toEqual(["load a"]);
    expect(checked).toEqual([]);
    await r.step();
    expect(checked).toEqual(["a"]);
    expect(r.closed).toEqual(["a"]);
    for (let i = 0; i < 4; i++) await r.step();
    expect(checked).toEqual(["a", "b", "c"]);
    expect(r.closed).toEqual(["a", "b", "c"]);
    expect(r.maxOpen).toBe(1);
  });

  it("skips the photo on screen and photos that already have a check", async () => {
    const r = rig();
    const checked: string[] = [];
    startBackgroundChecks({
      photos,
      skipId: "a",
      hasCheck: (id) => id === "b",
      whenIdle: r.whenIdle,
      load: r.load,
      check: (photo) => checked.push(photo.id),
    });
    await r.step();
    await r.step();
    await r.step();
    expect(checked).toEqual(["c"]);
    expect(r.events).toEqual(["load c"]);
  });

  it("does not check a photo that got a real check while it was decoding", async () => {
    const r = rig();
    const have = new Set<string>();
    const checked: string[] = [];
    startBackgroundChecks({
      photos: [{ id: "a" }],
      hasCheck: (id) => have.has(id),
      whenIdle: r.whenIdle,
      load: r.load,
      check: (photo) => checked.push(photo.id),
    });
    await r.step();
    have.add("a");
    await r.step();
    expect(checked).toEqual([]);
    expect(r.closed).toEqual(["a"]);
  });

  it("stops when cancelled while waiting: nothing more is decoded", async () => {
    const r = rig();
    const cancel = startBackgroundChecks({
      photos,
      hasCheck: () => false,
      whenIdle: r.whenIdle,
      load: r.load,
      check: () => {},
    });
    await r.step();
    await r.step();
    expect(r.events).toEqual(["load a"]);
    cancel();
    expect(r.idle).toHaveLength(0);
    await r.step();
    expect(r.events).toEqual(["load a"]);
  });

  it("closes a decoded bitmap when cancelled before its check, without checking it", async () => {
    const r = rig();
    const checked: string[] = [];
    const cancel = startBackgroundChecks({
      photos,
      hasCheck: () => false,
      whenIdle: r.whenIdle,
      load: r.load,
      check: (photo) => checked.push(photo.id),
    });
    await r.step();
    expect(r.open).toBe(1);
    cancel();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(checked).toEqual([]);
    expect(r.closed).toEqual(["a"]);
    expect(r.open).toBe(0);
  });

  it("closes a bitmap that arrives after cancelling, without checking it", async () => {
    const r = rig();
    let release = () => {};
    const checked: string[] = [];
    const cancel = startBackgroundChecks({
      photos,
      hasCheck: () => false,
      whenIdle: r.whenIdle,
      load: async (photo) => {
        const bitmap = await r.load(photo);
        await new Promise<void>((resolve) => (release = resolve));
        return bitmap;
      },
      check: (photo) => checked.push(photo.id),
    });
    await r.step();
    cancel();
    release();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(checked).toEqual([]);
    expect(r.closed).toEqual(["a"]);
    expect(r.open).toBe(0);
  });

  it("closes the bitmap and moves on when a decode or a check throws", async () => {
    const r = rig();
    const checked: string[] = [];
    startBackgroundChecks({
      photos,
      hasCheck: () => false,
      whenIdle: r.whenIdle,
      load: async (photo) => {
        if (photo.id === "a") throw new Error("decode failed");
        return r.load(photo);
      },
      check: (photo) => {
        if (photo.id === "b") throw new Error("out of memory");
        checked.push(photo.id);
      },
    });
    for (let i = 0; i < 6; i++) await r.step();
    expect(checked).toEqual(["c"]);
    expect(r.closed).toEqual(["b", "c"]);
    expect(r.open).toBe(0);
  });
});

describe("backgroundAllowed", () => {
  const ready = { shownChecked: true, working: null, hidden: false };

  it("runs once the shown photo is checked and the sheet is idle", () => {
    expect(backgroundAllowed(ready)).toBe(true);
  });

  it("waits for the shown photo, an upload in progress and the camera", () => {
    expect(backgroundAllowed({ ...ready, shownChecked: false })).toBe(false);
    expect(backgroundAllowed({ ...ready, working: "Preparing 1 of 2…" })).toBe(false);
    expect(backgroundAllowed({ ...ready, hidden: true })).toBe(false);
  });
});
