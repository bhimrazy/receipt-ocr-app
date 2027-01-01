import type { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { deleteObjects, s3Client } from "../src/index";

const config = {
  endpoint: "http://localhost:9000",
  region: "us-east-1",
  bucket: "receipt-ocr",
  accessKeyId: "test",
  secretAccessKey: "test",
  forcePathStyle: true,
};
const keys = (count: number) => Array.from({ length: count }, (_, i) => `originals/${i}.jpg`);

let send: MockInstance;
beforeEach(() => {
  send = vi.spyOn(s3Client(config), "send").mockResolvedValue({} as never);
});
afterEach(() => send.mockRestore());

const sentKeys = () =>
  send.mock.calls.map(([command]) =>
    (command as DeleteObjectsCommand).input.Delete!.Objects!.map((object) => object.Key),
  );

it("sends every key once, at most 1,000 to a request", async () => {
  await deleteObjects(config, keys(1000));
  expect(sentKeys()).toEqual([keys(1000)]);

  send.mockClear();
  await deleteObjects(config, keys(2001));
  expect(sentKeys().map((batch) => batch.length)).toEqual([1000, 1000, 1]);
  expect(sentKeys().flat()).toEqual(keys(2001));
});

it("fails when the store answers 200 but couldn't delete some of the files", async () => {
  const error = { Key: "originals/1.jpg", Code: "AccessDenied", Message: "Access Denied" };
  send.mockResolvedValueOnce({ Errors: [error, { ...error, Key: "originals/2.jpg" }] } as never);
  await expect(deleteObjects(config, keys(3))).rejects.toThrow("Failed to delete 2 object(s)");
});

it("fails when only a later request has a file left over", async () => {
  send
    .mockResolvedValueOnce({} as never)
    .mockResolvedValueOnce({ Errors: [{ Key: "originals/1000.jpg" }] } as never);
  await expect(deleteObjects(config, keys(1001))).rejects.toThrow("Failed to delete 1 object(s)");
});
