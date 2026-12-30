import { NoSuchKey } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import {
  backupManifestKey,
  backupObjectKey,
  getObject,
  ObjectNotFound,
  objectSize,
  originalObjectKey,
  probeBucket,
  receiptObjectKey,
  s3Client,
  signedDownloadUrl,
  signedGetUrl,
} from "../src/index";

const config = {
  endpoint: "http://localhost:9000",
  region: "us-east-1",
  bucket: "receipt-ocr",
  accessKeyId: "test",
  secretAccessKey: "test",
  forcePathStyle: true,
};

it("keeps originals under their own prefix, with no user in the key", () => {
  expect(originalObjectKey("r1", "ab12cd34")).toBe("originals/r1-ab12cd34.jpg");
});

const params = async (key: string) => new URL(await signedGetUrl(config, key)).searchParams;

describe("signedGetUrl (L5)", () => {
  it("serves PDFs as a download with a pinned type", async () => {
    const query = await params(receiptObjectKey("u1", "r1", "application/pdf", "ab12cd34"));
    expect(query.get("response-content-disposition")).toBe('attachment; filename="receipt.pdf"');
    expect(query.get("response-content-type")).toBe("application/pdf");
    // The default 600 s plus one 5-minute signing window.
    expect(query.get("X-Amz-Expires")).toBe("900");
  });

  it("keeps images inline with their sniffed type", async () => {
    const query = await params(receiptObjectKey("u1", "r1", "image/png", "ab12cd34"));
    expect(query.get("response-content-disposition")).toBe("inline");
    expect(query.get("response-content-type")).toBe("image/png");
  });

  describe("caching", () => {
    const key = receiptObjectKey("u1", "r1", "image/png", "ab12cd34");
    const at = (iso: string) => signedGetUrl(config, key, 600, Date.parse(iso));

    it("returns the same URL for every render inside a 5-minute window", async () => {
      const first = await at("2026-11-08T10:00:00.000Z");
      expect(await at("2026-11-08T10:02:30.000Z")).toBe(first);
      expect(await at("2026-11-08T10:04:59.999Z")).toBe(first);
    });

    it("changes the URL in the next window", async () => {
      expect(await at("2026-11-08T10:05:00.000Z")).not.toBe(await at("2026-11-08T10:04:59.999Z"));
    });

    it("dates the signature at the window start and caches privately for one window", async () => {
      const query = new URL(await at("2026-11-08T10:04:59.999Z")).searchParams;
      expect(query.get("X-Amz-Date")).toBe("20261108T100000Z");
      expect(query.get("response-cache-control")).toBe("private, max-age=300, immutable");
    });

    it("stays valid for at least expiresIn, even when handed out at the end of a window", async () => {
      for (const expiresIn of [120, 600]) {
        const handedOut = Date.parse("2026-11-08T10:04:59.999Z");
        const query = new URL(await signedGetUrl(config, key, expiresIn, handedOut)).searchParams;
        const expires =
          Date.parse("2026-11-08T10:00:00Z") + Number(query.get("X-Amz-Expires")) * 1000;
        expect(expires - handedOut).toBeGreaterThanOrEqual(expiresIn * 1000);
      }
    });
  });

  it("downloads anything unknown as octet-stream", async () => {
    const query = await params("users/u1/receipts/r1.bin");
    expect(query.get("response-content-type")).toBe("application/octet-stream");
    expect(query.get("response-content-disposition")).toMatch(/^attachment/);
  });
});

describe("probeBucket", () => {
  const failWith = (status: number) =>
    Object.assign(new Error(`HTTP ${status}`), { $metadata: { httpStatusCode: status } });

  it("treats a found or missing probe key as reachable, anything else as down", async () => {
    const send = vi.spyOn(s3Client(config), "send");
    send.mockResolvedValueOnce({} as never);
    await expect(probeBucket(config)).resolves.toBeUndefined();
    send.mockRejectedValueOnce(failWith(404) as never);
    await expect(probeBucket(config)).resolves.toBeUndefined();
    send.mockRejectedValueOnce(failWith(403) as never);
    await expect(probeBucket(config)).rejects.toThrow("HTTP 403");
    send.mockRejectedValueOnce(new Error("ECONNREFUSED") as never);
    await expect(probeBucket(config)).rejects.toThrow("ECONNREFUSED");
    send.mockRestore();
  });
});

describe("getObject", () => {
  it("throws ObjectNotFound for a missing key and passes other failures through", async () => {
    const send = vi.spyOn(s3Client(config), "send");
    send.mockRejectedValueOnce(new NoSuchKey({ message: "gone", $metadata: {} }) as never);
    await expect(getObject(config, "users/u1/receipts/r1.jpg")).rejects.toBeInstanceOf(
      ObjectNotFound,
    );
    send.mockRejectedValueOnce(new Error("ECONNRESET") as never);
    const other = await getObject(config, "users/u1/receipts/r1.jpg").catch((e: unknown) => e);
    expect(other).toBeInstanceOf(Error);
    expect(other).not.toBeInstanceOf(ObjectNotFound);
    send.mockRestore();
  });
});

describe("objectSize", () => {
  it("reads ContentLength, and a 404 as ObjectNotFound", async () => {
    const send = vi.spyOn(s3Client(config), "send");
    send.mockResolvedValueOnce({ ContentLength: 1234 } as never);
    await expect(objectSize(config, "users/u1/receipts/r1.jpg")).resolves.toBe(1234);
    send.mockRejectedValueOnce(
      Object.assign(new Error("NotFound"), { $metadata: { httpStatusCode: 404 } }) as never,
    );
    await expect(objectSize(config, "users/u1/receipts/r1.jpg")).rejects.toBeInstanceOf(
      ObjectNotFound,
    );
    send.mockRejectedValueOnce(
      Object.assign(new Error("HTTP 403"), { $metadata: { httpStatusCode: 403 } }) as never,
    );
    const other = await objectSize(config, "users/u1/receipts/r1.jpg").catch((e: unknown) => e);
    expect(other).not.toBeInstanceOf(ObjectNotFound);
    send.mockRestore();
  });
});

describe("backup objects", () => {
  it("files a backup under its tier and UTC day, with the manifest beside it", () => {
    const key = backupObjectKey(
      "weekly",
      new Date("2026-12-06T21:15:07.123Z"),
      "0f9e8d7c-1111-4222-8333-444455556666",
    );
    expect(key).toBe("weekly/2026-12-06/receipt-ocr-20261206T211507Z-0f9e8d7c.dump.age");
    expect(backupManifestKey(key)).toBe(
      "weekly/2026-12-06/receipt-ocr-20261206T211507Z-0f9e8d7c.manifest.json",
    );
  });

  it("signs a 5-minute, uncached download with a safe file name", async () => {
    const url = new URL(await signedDownloadUrl(config, "daily/x.dump.age", 'a"b.dump.age'));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-cache-control")).toBe("no-store");
    expect(url.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="a_b.dump.age"',
    );
  });
});
