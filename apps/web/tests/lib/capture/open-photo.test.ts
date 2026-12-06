import { describe, expect, it, vi } from "vitest";
import { openPhoto } from "@/lib/capture/open-photo";

const bitmap = () => ({ close: vi.fn() });

describe("openPhoto", () => {
  it("returns the bitmap and its starting edit", async () => {
    const b = bitmap();
    await expect(
      openPhoto(
        async () => b,
        async () => "edit",
        () => false,
      ),
    ).resolves.toEqual({
      bitmap: b,
      edit: "edit",
    });
    expect(b.close).not.toHaveBeenCalled();
  });

  it("closes the bitmap and gives nothing when cancelled while the edit was worked out", async () => {
    const b = bitmap();
    let cancelled = false;
    const opened = openPhoto(
      async () => b,
      async () => {
        // Another photo is opened while this one waits for the corner model.
        cancelled = true;
        return "edit";
      },
      () => cancelled,
    );
    await expect(opened).resolves.toBeNull();
    expect(b.close).toHaveBeenCalledTimes(1);
  });

  it("does not work out an edit for a photo cancelled while it decoded", async () => {
    const b = bitmap();
    const start = vi.fn();
    await expect(
      openPhoto(
        async () => b,
        start,
        () => true,
      ),
    ).resolves.toBeNull();
    expect(start).not.toHaveBeenCalled();
    expect(b.close).toHaveBeenCalledTimes(1);
  });

  it("closes the bitmap and passes the error on when the edit fails", async () => {
    const b = bitmap();
    const failing = async () => {
      throw new Error("canvas");
    };
    await expect(
      openPhoto(
        async () => b,
        failing,
        () => false,
      ),
    ).rejects.toThrow("canvas");
    expect(b.close).toHaveBeenCalledTimes(1);
  });
});
