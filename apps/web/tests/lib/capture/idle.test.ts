import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event?: { pointerId: number }) => void;

function stubWindow(idle: boolean) {
  const listeners: Record<string, Listener[]> = {};
  const win = {
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    ...(idle
      ? {
          requestIdleCallback: (task: () => void) => {
            task();
            return 7;
          },
          cancelIdleCallback: vi.fn(),
        }
      : {}),
  };
  vi.stubGlobal("window", win);
  return {
    fire: (type: string, pointerId = 1) => listeners[type]?.forEach((fn) => fn({ pointerId })),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("whenIdle", () => {
  it("uses the idle callback where there is one", async () => {
    stubWindow(true);
    const { whenIdle } = await import("@/lib/capture/idle");
    const task = vi.fn();
    whenIdle(task);
    expect(task).toHaveBeenCalledOnce();
  });

  it("without one, waits 200 ms and can be cancelled", async () => {
    stubWindow(false);
    const { whenIdle, IDLE_FALLBACK_MS } = await import("@/lib/capture/idle");
    const task = vi.fn();
    const cancel = whenIdle(task);
    vi.advanceTimersByTime(IDLE_FALLBACK_MS - 1);
    expect(task).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledOnce();
    const cancelled = vi.fn();
    whenIdle(cancelled)();
    vi.advanceTimersByTime(1000);
    expect(cancelled).not.toHaveBeenCalled();
    cancel();
  });

  it("without one, holds back while a pointer is down", async () => {
    const page = stubWindow(false);
    const { whenIdle, IDLE_FALLBACK_MS } = await import("@/lib/capture/idle");
    const task = vi.fn();
    whenIdle(task);
    page.fire("pointerdown");
    vi.advanceTimersByTime(IDLE_FALLBACK_MS * 3);
    expect(task).not.toHaveBeenCalled();
    page.fire("pointerup");
    vi.advanceTimersByTime(IDLE_FALLBACK_MS);
    expect(task).toHaveBeenCalledOnce();
  });

  it("counts each pointer, and lets go of all of them on cancel or blur", async () => {
    const page = stubWindow(false);
    const { whenIdle, IDLE_FALLBACK_MS } = await import("@/lib/capture/idle");
    const task = vi.fn();
    whenIdle(task);
    page.fire("pointerdown", 1);
    page.fire("pointerdown", 2);
    page.fire("pointerup", 1);
    vi.advanceTimersByTime(IDLE_FALLBACK_MS * 2);
    expect(task).not.toHaveBeenCalled();
    page.fire("pointercancel", 2);
    vi.advanceTimersByTime(IDLE_FALLBACK_MS);
    expect(task).toHaveBeenCalledOnce();

    const later = vi.fn();
    whenIdle(later);
    page.fire("pointerdown", 3);
    vi.advanceTimersByTime(IDLE_FALLBACK_MS * 2);
    expect(later).not.toHaveBeenCalled();
    page.fire("blur");
    vi.advanceTimersByTime(IDLE_FALLBACK_MS);
    expect(later).toHaveBeenCalledOnce();
  });
});
