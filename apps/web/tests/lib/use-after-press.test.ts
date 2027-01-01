import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPress } from "@/lib/use-after-press";

describe("createPress", () => {
  let page: EventTarget;
  let view: EventTarget;
  let press: ReturnType<typeof createPress>;
  const ran = vi.fn();
  const mouse = (type: string, button = 0) =>
    page.dispatchEvent(Object.assign(new Event(type), { button }));

  beforeEach(() => {
    vi.useFakeTimers();
    ran.mockClear();
    page = new EventTarget();
    view = new EventTarget();
    press = createPress();
    press.listen(page, view);
  });
  afterEach(() => vi.useRealTimers());

  it("waits for the release and the click after it", () => {
    press.after(ran);
    expect(ran).toHaveBeenCalledTimes(1);

    mouse("mousedown");
    press.after(ran);
    mouse("mouseup");
    expect(ran).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(ran).toHaveBeenCalledTimes(2);
  });

  it("doesn't wait for a right-click, which may never be released", () => {
    mouse("mousedown", 2);
    press.after(ran);
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the window loses focus", () => view.dispatchEvent(new Event("blur"))],
    ["the press is cancelled", () => mouse("pointercancel")],
    ["Control-click opens a menu", () => mouse("contextmenu")],
  ])("stops waiting when %s", (_, end) => {
    mouse("mousedown");
    press.after(ran);
    end();
    vi.runAllTimers();
    expect(ran).toHaveBeenCalledTimes(1);
    press.after(ran);
    expect(ran).toHaveBeenCalledTimes(2);
  });
});
