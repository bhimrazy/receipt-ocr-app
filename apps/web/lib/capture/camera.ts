/**
 * Camera access for the in-app capture sheet. Frames stay in memory on the device until the
 * user uploads them.
 */
import { hasFrame, nextFrame } from "./video-frame";

export type CameraSupport = "ok" | "insecure" | "unsupported";

/** Whether getUserMedia can work here. Plain HTTP (other than localhost) never gets a camera. */
export function cameraSupport(env: {
  isSecureContext?: boolean;
  mediaDevices?: { getUserMedia?: unknown };
}): CameraSupport {
  if (env.isSecureContext === false) return "insecure";
  return typeof env.mediaDevices?.getUserMedia === "function" ? "ok" : "unsupported";
}

export function browserCameraSupport(): CameraSupport {
  if (typeof window === "undefined") return "unsupported";
  return cameraSupport({
    isSecureContext: window.isSecureContext,
    mediaDevices: navigator.mediaDevices,
  });
}

/** Touch-first devices (phones, tablets) and narrow viewports get the camera; desktops don't. */
export const CAMERA_MEDIA_QUERY = "(pointer: coarse), (max-width: 767px)";

export function wantsCamera(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(CAMERA_MEDIA_QUERY).matches === true;
}

/** Installed to the home screen. iOS reports it through `navigator.standalone`. */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type CameraProblem =
  "denied" | "missing" | "busy" | "insecure" | "unsupported" | "ended" | "failed";

export function cameraProblem(error: unknown): CameraProblem {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "missing";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "busy";
    case "SecurityError":
      return "insecure";
    case "TypeError":
      return "unsupported";
    default:
      return "failed";
  }
}

export function cameraProblemMessage(problem: CameraProblem, standalone: boolean): string {
  switch (problem) {
    case "denied":
      return standalone
        ? "Camera access is off for this app. Allow it in your phone's settings, or use your phone's camera app instead."
        : "Camera access was blocked. Allow it in your browser's site settings, or use your phone's camera app instead.";
    case "missing":
      return "No camera was found on this device.";
    case "busy":
      return "The camera is in use by another app. Close that app and try again.";
    case "insecure":
      return "The camera only works over a secure (https) connection.";
    case "unsupported":
      return "This browser can't open the camera here. Use your phone's camera app instead.";
    case "ended":
      return "The camera stopped. Try again, or use your phone's camera app instead.";
    default:
      return "The camera didn't start. Try again, or use your phone's camera app instead.";
  }
}

/**
 * The back camera at about 5 MP, 4:3: a receipt that fills the frame then fills an upload
 * (`MODEL_LONG_EDGE`), and the phone doesn't hold the page for a second to read a 12 MP frame.
 * Landscape numbers in either orientation: browsers match them to the sensor and turn the frame.
 */
const CAMERA_SIZE = { width: { ideal: 2560 }, height: { ideal: 1920 } };

type Supported = MediaTrackSupportedConstraints & { resizeMode?: boolean };

/**
 * Ideal values never fail. Chrome counts a wide 16:9 mode cropped to 4:3 as a match, though, which
 * loses part of the view, so browsers with `resizeMode` are first asked for an uncropped 4:3 mode
 * at least as large. A camera without one ignores the `advanced` set.
 */
export function cameraConstraints(
  supported: Supported = navigator.mediaDevices.getSupportedConstraints?.() ?? {},
): MediaTrackConstraints {
  const uncropped = {
    facingMode: "environment",
    resizeMode: "none",
    aspectRatio: { min: 1.32, max: 1.35 },
    width: { min: CAMERA_SIZE.width.ideal },
  };
  return {
    facingMode: { ideal: "environment" },
    ...CAMERA_SIZE,
    ...(supported.resizeMode && { advanced: [uncropped] }),
  };
}

/** Opens the camera; retries with any camera when the constraints can't be met. */
export async function openCamera(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: cameraConstraints() });
  } catch (error) {
    if (error instanceof Error && error.name === "OverconstrainedError") {
      return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }
    throw error;
  }
}

/** A camera interrupted for longer than this is reopened. */
export const MUTED_RESTART_MS = 3000;

/**
 * Follows a camera that stops giving pictures while its stream stays open: the phone mutes the
 * track when something else needs the camera or the system is short of memory, and the video goes
 * black with no error. `lost` and `back` mark the start and end; `stuck` comes when it isn't back
 * after MUTED_RESTART_MS. `ended` means the camera is gone. Returns a function that stops watching.
 */
export function watchTrack(
  track: MediaStreamTrack,
  on: { lost(): void; back(): void; stuck(): void; ended(): void },
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mute = () => {
    clearTimeout(timer);
    timer = setTimeout(on.stuck, MUTED_RESTART_MS);
    on.lost();
  };
  const unmute = () => {
    clearTimeout(timer);
    on.back();
  };
  track.addEventListener("mute", mute);
  track.addEventListener("unmute", unmute);
  track.addEventListener("ended", on.ended);
  if (track.muted) mute();
  return () => {
    clearTimeout(timer);
    track.removeEventListener("mute", mute);
    track.removeEventListener("unmute", unmute);
    track.removeEventListener("ended", on.ended);
  };
}

export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((track) => track.stop());
}

type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchSettings = MediaTrackSettings & { torch?: boolean };

/** What the torch button shows. Read from the track: an interruption can turn the torch off. */
export function torchState(track: MediaStreamTrack | undefined) {
  const caps = track?.getCapabilities?.() as TorchCapabilities | undefined;
  const settings = track?.getSettings?.() as TorchSettings | undefined;
  return { supported: caps?.torch === true, on: settings?.torch === true };
}

export async function setTorch(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  try {
    await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/** Gives up on a paint after this long: a hidden page gets no animation frames. */
export const PAINT_TIMEOUT_MS = 500;

/** Resolves once what React has just rendered is on screen: the second frame follows its paint. */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PAINT_TIMEOUT_MS);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}

export const CAPTURE_JPEG_QUALITY = 0.92;

/** The tray shows 48 x 64 CSS px; this is that at 3x. */
export const THUMB = { width: 144, height: 192 };

export type Photo = { blob: Blob; thumb: Blob };

function jpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("capture failed"))),
      "image/jpeg",
      quality,
    ),
  );
}

/**
 * No channel of any pixel above this (of 255) means there is no picture. A phone's empty frame is
 * exactly black, while even a very dark photo has sensor noise and a brightest spot.
 */
export const BLANK_LEVEL = 8;
/** A blank frame is read again this many times, after a wait: the camera may still be starting. */
export const BLANK_RETRIES = 2;
export const BLANK_WAIT_MS = 300;

function isBlank({ data }: ImageData): boolean {
  for (let i = 0; i < data.length; i += 4) {
    if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > BLANK_LEVEL) return false;
  }
  return true;
}

/**
 * Takes the photo: the current video frame at full resolution as a JPEG with no metadata, and a
 * small copy for the tray, so showing it doesn't decode the full photo. Reading the frame can hold
 * the page on a phone, so anything to show first must already be `painted`. Just after opening, an
 * iPhone can give a black frame with nothing else to show for it, so a blank one is never saved.
 */
export async function takePhoto(video: HTMLVideoElement): Promise<Photo> {
  const canvas = document.createElement("canvas");
  const small = document.createElement("canvas");
  try {
    const ctx = canvas.getContext("2d");
    const smallCtx = small.getContext("2d", { willReadFrequently: true });
    if (!ctx || !smallCtx) throw new Error("camera not ready");
    for (let retries = BLANK_RETRIES; ; retries--) {
      if (!hasFrame(video)) throw new Error("camera not ready");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      small.width = THUMB.width;
      small.height = THUMB.height;
      ctx.drawImage(video, 0, 0);
      // Fills the thumbnail and crops the overflow evenly, like `object-cover`.
      const scale = Math.max(small.width / canvas.width, small.height / canvas.height);
      const [w, h] = [canvas.width * scale, canvas.height * scale];
      smallCtx.drawImage(canvas, (small.width - w) / 2, (small.height - h) / 2, w, h);
      if (!isBlank(smallCtx.getImageData(0, 0, small.width, small.height))) break;
      if (retries === 0) throw new Error("camera not ready");
      await new Promise((resolve) => setTimeout(resolve, BLANK_WAIT_MS));
      await nextFrame(video);
    }
    const [blob, thumb] = await Promise.all([jpeg(canvas, CAPTURE_JPEG_QUALITY), jpeg(small, 0.8)]);
    return { blob, thumb };
  } finally {
    // The frame holds four bytes a pixel until garbage collection otherwise.
    canvas.width = canvas.height = 0;
    small.width = small.height = 0;
  }
}
