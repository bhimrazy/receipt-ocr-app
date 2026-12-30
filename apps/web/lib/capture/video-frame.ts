/** A video that has not given a frame after this long has none to give right now. */
export const FRAME_TIMEOUT_MS = 2000;
const NEXT_FRAME_TIMEOUT_MS = 1000;
const HAVE_CURRENT_DATA = 2;

/** False while the camera is interrupted or starting: a frame read then is black, or an error. */
export const hasFrame = (video: HTMLVideoElement) =>
  video.videoWidth > 0 && !(video.readyState < HAVE_CURRENT_DATA);

/**
 * The video's current frame as a bitmap, or null when it has none. The camera can lose its picture
 * for a moment, and the browser then rejects the read or never answers it; neither may stop the
 * checks that follow, so an answer after FRAME_TIMEOUT_MS is closed and forgotten.
 */
export async function frameBitmap(
  video: HTMLVideoElement,
  options: ImageBitmapOptions,
): Promise<ImageBitmap | null> {
  if (!hasFrame(video)) return null;
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = createImageBitmap(video, options).then(
    (bitmap) => {
      if (!late) return bitmap;
      bitmap.close();
      return null;
    },
    () => null,
  );
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      late = true;
      resolve(null);
    }, FRAME_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves with the video's next frame, or after a second when it gives none. */
export function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, NEXT_FRAME_TIMEOUT_MS);
    video.requestVideoFrameCallback?.(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
