import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BLANK_LEVEL,
  BLANK_RETRIES,
  BLANK_WAIT_MS,
  CAMERA_MEDIA_QUERY,
  cameraConstraints,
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

describe("cameraConstraints", () => {
  it("asks for the back camera at 5 MP, 4:3", () => {
    expect(cameraConstraints({})).toEqual({
      facingMode: { ideal: "environment" },
      width: { ideal: 2560 },
      height: { ideal: 1920 },
    });
  });

  it("first asks a browser that may crop for an uncropped 4:3 mode of the back camera", () => {
    const { advanced, ...rest } = cameraConstraints({ resizeMode: true });
    expect(rest).toEqual(cameraConstraints({}));
    expect(advanced).toEqual([
      {
        facingMode: "environment",
        resizeMode: "none",
        aspectRatio: { min: 1.32, max: 1.35 },
        width: { min: 2560 },
      },
    ]);
    // 4:3 passes, a 16:9 mode doesn't.
    const { min, max } = advanced![0]!.aspectRatio as { min: number; max: number };
    expect(4 / 3 > min && 4 / 3 < max).toBe(true);
    expect(16 / 9 > max).toBe(true);
  });
});

describe("takePhoto", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /**
   * Canvases that remember their draws. `reads` gives the brightest pixel of each frame read in
   * turn (the last one repeats); the rest of the frame is black.
   */
  function stubCanvases(reads: [number, number, number][] = [[200, 200, 200]]) {
    const made: { width: number; height: number; draws: unknown[][] }[] = [];
    let read = 0;
    const getImageData = (_x: number, _y: number, width: number, height: number) => {
      const data = new Uint8ClampedArray(width * height * 4);
      data.set(reads[Math.min(read++, reads.length - 1)]!, data.length - 4);
      return { data };
    };
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          draws: [] as unknown[][],
          getContext: () => ({
            drawImage: (...args: unknown[]) => canvas.draws.push(args),
            getImageData,
          }),
          toBlob: (done: (b: Blob) => void) => done(new Blob([`${canvas.width}x${canvas.height}`])),
        };
        made.push(canvas);
        return canvas;
      },
    });
    return made;
  }
  const camera = (over = {}) =>
    ({
      videoWidth: 1920,
      videoHeight: 2560,
      readyState: 4,
      requestVideoFrameCallback: (next: () => void) => setTimeout(next, 33),
      ...over,
    }) as unknown as HTMLVideoElement;
  const readsOf = (made: { draws: unknown[][] }[], video: HTMLVideoElement) =>
    made.flatMap((c) => c.draws).filter(([source]) => source === video).length;

  it("gives the full frame to upload and a small copy of it for the tray", async () => {
    const made = stubCanvases();
    const video = camera();
    const taking = takePhoto(video);
    // Read when called, before anything is awaited, and from the video only once.
    expect(readsOf(made, video)).toBe(1);
    const { blob, thumb } = await taking;
    await expect(blob.text()).resolves.toBe("1920x2560");
    await expect(thumb.text()).resolves.toBe(`${THUMB.width}x${THUMB.height}`);
    expect(made.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });

  it("refuses a video with no picture instead of saving a black photo", async () => {
    stubCanvases();
    for (const video of [camera({ videoWidth: 0, videoHeight: 0 }), camera({ readyState: 1 })]) {
      await expect(takePhoto(video)).rejects.toThrow("camera not ready");
    }
  });

  it("reads a blank frame again, and saves the first one with a picture", async () => {
    vi.useFakeTimers();
    const made = stubCanvases([
      [0, 0, 0],
      [BLANK_LEVEL, BLANK_LEVEL, BLANK_LEVEL],
      [90, 80, 70],
    ]);
    const video = camera();
    const taking = takePhoto(video);
    await vi.advanceTimersByTimeAsync(BLANK_WAIT_MS);
    // The wait is over, but the video has not given a new frame yet.
    expect(readsOf(made, video)).toBe(1);
    await vi.advanceTimersByTimeAsync(33);
    expect(readsOf(made, video)).toBe(2);
    await vi.advanceTimersByTimeAsync(BLANK_WAIT_MS + 33);
    await expect(taking).resolves.toHaveProperty("blob");
    expect(readsOf(made, video)).toBe(3);
  });

  it("gives up on a camera that stays blank, even one that sends no new frame", async () => {
    vi.useFakeTimers();
    for (const over of [{}, { requestVideoFrameCallback: () => 0 }]) {
      const made = stubCanvases([[0, 0, 0]]);
      const video = camera(over);
      const taking = expect(takePhoto(video)).rejects.toThrow("camera not ready");
      await vi.advanceTimersByTimeAsync(5000);
      await taking;
      expect(readsOf(made, video)).toBe(1 + BLANK_RETRIES);
      expect(made.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    }
  });

  it("keeps a photo of a dark room: one spot just above black, in any one colour, is enough", async () => {
    for (const spot of [
      [BLANK_LEVEL + 1, 0, 0],
      [0, BLANK_LEVEL + 1, 0],
      [0, 0, BLANK_LEVEL + 1],
    ] as [number, number, number][]) {
      const made = stubCanvases([spot]);
      const video = camera();
      await expect(takePhoto(video)).resolves.toHaveProperty("blob");
      expect(readsOf(made, video)).toBe(1);
    }
  });
});
