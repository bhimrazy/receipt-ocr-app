import { describe, expect, it } from "vitest";
import { startBackgroundChecks } from "@/lib/capture/background-check";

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
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
  };
}

describe("startBackgroundChecks", () => {
  it("checks one photo at a time, in idle time, closing each bitmap before the next", async () => {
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
    expect(r.idle).toHaveLength(1);
    await r.step();
    expect(checked).toEqual(["a"]);
    expect(r.closed).toEqual(["a"]);
    await r.step();
    await r.step();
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
    expect(checked).toEqual(["c"]);
    expect(r.events).toEqual(["load c"]);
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
    expect(r.events).toEqual(["load a"]);
    cancel();
    expect(r.idle).toHaveLength(0);
    await r.step();
    expect(r.events).toEqual(["load a"]);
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
    for (let i = 0; i < 5; i++) await Promise.resolve();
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
    await r.step();
    await r.step();
    await r.step();
    expect(checked).toEqual(["c"]);
    expect(r.closed).toEqual(["b", "c"]);
    expect(r.open).toBe(0);
  });
});
