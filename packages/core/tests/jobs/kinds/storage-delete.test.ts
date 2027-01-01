import { s3Client } from "@receipt-ocr/storage";
import { ConfigProvider, Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { loadStorageConfig } from "../../../src/config";
import type { Job } from "../../../src/jobs/definition";
import { storageDelete } from "../../../src/jobs/kinds/storage-delete";
import { Storage } from "../../../src/services";

const env = {
  S3_ENDPOINT: "http://localhost:9000",
  S3_REGION: "us-east-1",
  S3_BUCKET: "receipt-ocr",
  S3_ACCESS_KEY_ID: "test",
  S3_SECRET_ACCESS_KEY: "test",
};
const settings = (record: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnvRecord(record, { preserveEmptyStrings: true }));

/** The job against the real storage service; only the S3 client's answer is made up. */
const run = (record: Record<string, string> = env) =>
  Effect.runPromise(
    storageDelete
      .run(
        { keys: ["originals/a.jpg", "originals/b.jpg"] },
        { job: {} as Job, attempt: 1, worker: "w" },
      )
      .pipe(
        Effect.match({ onSuccess: (done) => done, onFailure: (failure) => failure }),
        Effect.provide(Layer.merge(Storage.Live, settings(record))),
      ),
  );

let send: MockInstance;
beforeEach(async () => {
  const config = await Effect.runPromise(loadStorageConfig.pipe(Effect.provide(settings(env))));
  send = vi.spyOn(s3Client(config), "send").mockResolvedValue({} as never);
});
afterEach(() => send.mockRestore());

it("retries when the store kept one of the files, and finishes once they are all gone", async () => {
  send.mockResolvedValueOnce({
    Errors: [{ Key: "originals/b.jpg", Code: "InternalError" }],
  } as never);
  expect(await run()).toMatchObject({ _tag: "RetryableJobError", kind: "storage-error" });
  expect(await run()).toEqual({ deleted: 2 });
});

it("retries when the store can't be reached", async () => {
  send.mockRejectedValueOnce(new Error("ECONNREFUSED"));
  expect(await run()).toMatchObject({ _tag: "RetryableJobError", kind: "storage-error" });
});

it("gives up at once when storage isn't set up", async () => {
  const { S3_BUCKET: _, ...noBucket } = env;
  expect(await run(noBucket)).toMatchObject({ _tag: "NonRetryableJobError", kind: "storage-off" });
  expect(send).not.toHaveBeenCalled();
});
