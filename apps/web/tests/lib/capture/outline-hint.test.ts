import { describe, expect, it } from "vitest";
import {
  containBox,
  createAnnouncer,
  HINT_MIN_SHOW_MS,
  HINTS,
  holdHint,
  MOVING_MS,
  wantedHint,
} from "@/lib/capture/outline-hint";

describe("wantedHint", () => {
  it("waits for each state to last before it speaks", () => {
    expect(wantedHint("searching", 1000, 0)).toBeNull();
    expect(wantedHint("searching", 1600, 0)).toBe(HINTS.searching);
    expect(wantedHint("tracking", 1200, 0)).toBeNull();
    expect(wantedHint("tracking", 1600, 0)).toBe(HINTS.tracking);
  });

  it("asks to hold steady only while the outline moves", () => {
    expect(wantedHint("tracking", 1600, MOVING_MS - 1)).toBe(HINTS.tracking);
    expect(wantedHint("tracking", 1600, MOVING_MS)).toBeNull();
    expect(wantedHint("tracking", 9000, 1000)).toBeNull();
  });

  it("says the edges are unclear for an outline that is steady yet still not sure", () => {
    expect(wantedHint("tracking", 4500, 100)).toBe(HINTS.tracking);
    expect(wantedHint("tracking", 4500, 3000)).toBe(HINTS.unsure);
  });

  it("keeps the edges hint until the outline is sure or lost", () => {
    expect(wantedHint("tracking", 6000, 100, HINTS.unsure)).toBe(HINTS.unsure);
    expect(wantedHint("sure", 100, 100, HINTS.unsure)).toBeNull();
    expect(wantedHint("searching", 100, 0, HINTS.unsure)).toBeNull();
  });

  it("is silent once sure", () => {
    expect(wantedHint("sure", 9000, 9000)).toBeNull();
  });
});

describe("holdHint", () => {
  it("keeps a shown hint for its minimum time, then follows the wanted one", () => {
    const shown = { text: HINTS.tracking, since: 0 };
    expect(holdHint(shown, null, HINT_MIN_SHOW_MS - 1)).toBe(shown);
    expect(holdHint(shown, null, HINT_MIN_SHOW_MS)).toBeNull();
    expect(holdHint(shown, HINTS.unsure, HINT_MIN_SHOW_MS)).toEqual({
      text: HINTS.unsure,
      since: HINT_MIN_SHOW_MS,
    });
  });

  it("shows a new hint at once when none is up", () => {
    expect(holdHint(null, HINTS.searching, 100)).toEqual({ text: HINTS.searching, since: 100 });
  });
});

describe("createAnnouncer", () => {
  it("announces a message after it held for a second, once", () => {
    const say = createAnnouncer();
    expect(say("Hold steady", 0)).toBeNull();
    expect(say("Hold steady", 900)).toBeNull();
    expect(say("Hold steady", 1100)).toBe("Hold steady");
    expect(say("Hold steady", 9000)).toBeNull();
  });

  it("does not repeat a message within five seconds of a wavering state", () => {
    const say = createAnnouncer();
    say("Receipt found", 0);
    expect(say("Receipt found", 1000)).toBe("Receipt found");
    say(null, 1500);
    say("Receipt found", 2000);
    expect(say("Receipt found", 3100)).toBeNull();
    say(null, 3200);
    say("Receipt found", 6000);
    expect(say("Receipt found", 7100)).toBe("Receipt found");
  });
});

describe("containBox", () => {
  it("fits a video inside the stage and centres it", () => {
    expect(containBox(400, 800, 400, 300)).toEqual({ left: 0, top: 250, width: 400, height: 300 });
    expect(containBox(800, 400, 800, 800)).toEqual({ left: 200, top: 0, width: 400, height: 400 });
  });

  it("is null until both sizes are known", () => {
    expect(containBox(0, 800, 400, 300)).toBeNull();
    expect(containBox(400, 800, 0, 0)).toBeNull();
  });
});
