import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAMERA_MEDIA_QUERY,
  framePoster,
  MUTED_RESTART_MS,
  painted,
  PAINT_TIMEOUT_MS,
  takePhoto,
  THUMB,
  wantsCamera,
  watchTrack,
} from "@/lib/capture/camera";

function stubWindow(matches: (q: string) => boolean) {
  vi.stubGlobal("window", { matchMedia: (q: string) => ({ matches: matches(q) }) });
}

describe("wantsCamera", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is true when the media query matches (touch or narrow)", () => {
    stubWindow((q) => q === CAMERA_MEDIA_QUERY);
    expect(wantsCamera()).toBe(true);
  });

  it("is false on a fine-pointer desktop", () => {
    stubWindow(() => false);
    expect(wantsCamera()).toBe(false);
  });

  it("is false without a window", () => {
    expect(wantsCamera()).toBe(false);
  });
});

describe("painted", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function setup() {
    vi.useFakeTimers();
    const frames: (() => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (fn: () => void) => frames.push(fn));
    const done = vi.fn();
    void painted().then(done);
    return { done, frame: () => frames.shift()!() };
  }

  it("waits for the frame after the one that paints", async () => {
    const { done, frame } = setup();
    frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    frame();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
  });

  it("goes on without a frame when the page is hidden", async () => {
    const { done } = setup();
    await vi.advanceTimersByTimeAsync(PAINT_TIMEOUT_MS);
    expect(done).toHaveBeenCalledOnce();
  });
});

describe("watchTrack", () => {
  afterEach(() => vi.useRealTimers());

  function setup(muted = false) {
    vi.useFakeTimers();
    const track = Object.assign(new EventTarget(), { muted }) as unknown as MediaStreamTrack;
    const on = { lost: vi.fn(), back: vi.fn(), stuck: vi.fn(), ended: vi.fn() };
    const stop = watchTrack(track, on);
    return { on, stop, fire: (type: string) => track.dispatchEvent(new Event(type)) };
  }

  it("reports a short interruption and its end, without asking for a restart", () => {
    const { on, fire } = setup();
    fire("mute");
    expect(on.lost).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MUTED_RESTART_MS - 1);
    fire("unmute");
    expect(on.back).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MUTED_RESTART_MS * 2);
    expect(on.stuck).not.toHaveBeenCalled();
  });

  it("asks for a restart when the picture doesn't come back, also from a camera opened muted", () => {
    const { on } = setup(true);
    expect(on.lost).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MUTED_RESTART_MS);
    expect(on.stuck).toHaveBeenCalledTimes(1);
  });

  it("says nothing more once stopped, even mid-interruption", () => {
    const { on, stop, fire } = setup();
    fire("mute");
    stop();
    fire("unmute");
    fire("ended");
    vi.advanceTimersByTime(MUTED_RESTART_MS * 2);
    expect(on.back).not.toHaveBeenCalled();
    expect(on.ended).not.toHaveBeenCalled();
    expect(on.stuck).not.toHaveBeenCalled();
  });
});

describe("takePhoto", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubCanvases() {
    const made: { width: number; height: number; draws: unknown[][] }[] = [];
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          draws: [] as unknown[][],
          getContext: () => ({ drawImage: (...args: unknown[]) => canvas.draws.push(args) }),
          toBlob: (done: (b: Blob) => void) => done(new Blob([`${canvas.width}x${canvas.height}`])),
        };
        made.push(canvas);
        return canvas;
      },
    });
    return made;
  }

  it("gives the full frame to upload and a small copy of it for the tray", async () => {
    const made = stubCanvases();
    const video = { videoWidth: 3024, videoHeight: 4032, readyState: 4 } as HTMLVideoElement;
    const taking = takePhoto(video);
    // Read at the tap, before anything is awaited, and from the video only once.
    expect(made.flatMap((c) => c.draws).filter(([source]) => source === video)).toHaveLength(1);
    const { blob, thumb } = await taking;
    await expect(blob.text()).resolves.toBe("3024x4032");
    await expect(thumb.text()).resolves.toBe(`${THUMB.width}x${THUMB.height}`);
    expect(made.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });

  it("refuses a video with no picture instead of saving a black photo", async () => {
    stubCanvases();
    for (const video of [
      { videoWidth: 0, videoHeight: 0, readyState: 4 },
      { videoWidth: 3024, videoHeight: 4032, readyState: 1 },
    ]) {
      await expect(takePhoto(video as HTMLVideoElement)).rejects.toThrow("camera not ready");
    }
  });
});

describe("framePoster", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubCanvas() {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: () => {} }),
      toDataURL: () => `data:${canvas.width}x${canvas.height}`,
    };
    vi.stubGlobal("document", { createElement: () => canvas });
    return canvas;
  }

  it("is the whole frame, 480 px on its long side, and frees its canvas", () => {
    const canvas = stubCanvas();
    const video = { videoWidth: 3024, videoHeight: 4032, readyState: 4 } as HTMLVideoElement;
    expect(framePoster(video)).toBe("data:360x480");
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it("is missing, never an error, when there is no frame or it can't be drawn", () => {
    const canvas = stubCanvas();
    expect(
      framePoster({ videoWidth: 3024, videoHeight: 4032, readyState: 1 } as HTMLVideoElement),
    ).toBeUndefined();
    canvas.toDataURL = () => {
      throw new Error("out of memory");
    };
    expect(
      framePoster({ videoWidth: 3024, videoHeight: 4032, readyState: 4 } as HTMLVideoElement),
    ).toBeUndefined();
  });
});
