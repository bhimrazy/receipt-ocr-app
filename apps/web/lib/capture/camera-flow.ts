/**
 * Which full-screen sheet is on top while the camera and the review hand over to each other.
 * The incoming sheet fades in over the outgoing one, which stays mounted until the fade is done,
 * so the upload page never shows between them.
 *
 * - `closed`: no camera.
 * - `open`: the camera is up; the review (if any) is hidden underneath.
 * - `leaving`: Done was pressed; the review is open over the camera, which is about to unmount.
 * - `entering`: Retake; the camera is fading in over the still-open review.
 */
export type CameraFlow = "closed" | "open" | "leaving" | "entering";

export type CameraFlowEvent = "open" | "retake" | "done" | "close" | "reviewShown" | "cameraShown";

export function cameraFlow(state: CameraFlow, event: CameraFlowEvent): CameraFlow {
  switch (event) {
    case "open":
      return state === "closed" ? "open" : state;
    case "retake":
      return state === "closed" ? "entering" : state;
    case "done":
      return state === "open" || state === "entering" ? "leaving" : state;
    case "close":
      return "closed";
    case "reviewShown":
      return state === "leaving" ? "closed" : state;
    case "cameraShown":
      return state === "entering" ? "open" : state;
  }
}

/** The camera is rendered in every state but `closed`. */
export const cameraMounted = (state: CameraFlow) => state !== "closed";

/** The review closes (keeping its edits) only once the camera has fully covered it. */
export const reviewHidden = (state: CameraFlow) => state === "open";
