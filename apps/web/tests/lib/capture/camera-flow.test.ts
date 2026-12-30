import { describe, expect, it } from "vitest";
import {
  cameraFlow,
  cameraMounted,
  reviewHidden,
  type CameraFlow,
  type CameraFlowEvent,
} from "@/lib/capture/camera-flow";

const run = (start: CameraFlow, ...events: CameraFlowEvent[]) => events.reduce(cameraFlow, start);

describe("cameraFlow", () => {
  it("keeps the camera mounted under the review until the review has faded in", () => {
    const leaving = run("closed", "open", "done");
    expect(leaving).toBe("leaving");
    expect(cameraMounted(leaving)).toBe(true);
    expect(reviewHidden(leaving)).toBe(false);
    expect(cameraFlow(leaving, "reviewShown")).toBe("closed");
  });

  it("hides the review only once a retake's camera has faded in over it", () => {
    const entering = run("closed", "retake");
    expect(cameraMounted(entering)).toBe(true);
    expect(reviewHidden(entering)).toBe(false);
    const open = cameraFlow(entering, "cameraShown");
    expect(open).toBe("open");
    expect(reviewHidden(open)).toBe(true);
  });

  it("ignores a shown callback from the sheet that is not fading in", () => {
    expect(cameraFlow("open", "reviewShown")).toBe("open");
    expect(cameraFlow("leaving", "cameraShown")).toBe("leaving");
    expect(cameraFlow("closed", "reviewShown")).toBe("closed");
  });

  it("closing always unmounts the camera", () => {
    for (const state of ["open", "leaving", "entering"] as const) {
      expect(cameraFlow(state, "close")).toBe("closed");
    }
  });

  it("a second Done or a second open changes nothing", () => {
    expect(cameraFlow("leaving", "done")).toBe("leaving");
    expect(cameraFlow("open", "open")).toBe("open");
    expect(cameraFlow("closed", "done")).toBe("closed");
  });
});
