import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UploadOutcome } from "@/lib/capture/batch-queue";
import { initialEdit } from "@/lib/capture/edit-state";
import { noteOriginal } from "@/lib/capture/note-original";
import { takeOriginal } from "@/lib/capture/original-photo";
import { originalQueue } from "@/lib/capture/original-queue";
import { receiptUpload, uploadReceipt } from "@/lib/capture/upload-receipt";
import { postReceipt } from "@/lib/capture/upload-request";

vi.mock("@/lib/capture/upload-request", () => ({ postReceipt: vi.fn() }));

const answer = (outcome: UploadOutcome) => vi.mocked(postReceipt).mockResolvedValue(outcome);
const photo = new Blob(["photo"]);
function edited() {
  const file = new File(["receipt"], "receipt.jpg", { type: "image/jpeg" });
  noteOriginal(file, photo, { ...initialEdit(), filter: "bw" }, true);
  return file;
}

describe("uploading a receipt that has an original", () => {
  const add = vi.spyOn(originalQueue, "add").mockImplementation(() => {});
  beforeEach(() => add.mockClear());

  it("queues the original once the receipt is up, and lets go of it", async () => {
    const file = edited();
    const upload = receiptUpload(file, "o1", true);
    answer({ ok: false, error: "offline" });
    await uploadReceipt(upload, "queued");
    expect(add).not.toHaveBeenCalled();
    answer({ ok: true, receiptId: "r1" });
    expect(await uploadReceipt(upload, "queued")).toEqual({ ok: true, receiptId: "r1" });
    expect(add).toHaveBeenCalledExactlyOnceWith({
      receiptId: "r1",
      organizationId: "o1",
      photo: expect.objectContaining({ blob: photo }),
    });
    expect(takeOriginal(file)).toBeUndefined();
  });

  it("holds and queues nothing while originals are off", async () => {
    const file = edited();
    const upload = receiptUpload(file, "o1", false);
    expect(takeOriginal(file)).toBeUndefined();
    answer({ ok: true, receiptId: "r1" });
    await uploadReceipt(upload, "instant");
    expect(add).not.toHaveBeenCalled();
  });

  it("reports the upload as done even when queueing the original throws", async () => {
    add.mockImplementationOnce(() => {
      throw new Error("broken");
    });
    answer({ ok: true, receiptId: "r1" });
    const upload = receiptUpload(edited(), "o1", true);
    expect(await uploadReceipt(upload, "instant")).toEqual({ ok: true, receiptId: "r1" });
  });
});
