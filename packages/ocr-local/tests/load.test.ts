import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  checkDetectorOutput,
  checkRecogniserOutput,
  fetchVerified,
  ModelIntegrityError,
  ModelShapeError,
} from "../src/load";
import type { ModelFile } from "../src/models";

const good = new TextEncoder().encode("model bytes");
const file: ModelFile = {
  name: "det.onnx",
  bytes: good.length,
  sha256: createHash("sha256").update(good).digest("hex"),
};
const BASE = "https://app.test/ocr/model-1/";

/** A fetch that serves each body in turn and records the cache mode asked for. */
function serving(...bodies: Uint8Array[]) {
  const calls: { url: string; cache?: RequestCache }[] = [];
  const fn = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
    calls.push({ url: String(url), cache: init?.cache });
    return new Response(bodies[Math.min(calls.length - 1, bodies.length - 1)]!.slice());
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe("fetchVerified", () => {
  it("returns the bytes when the checksum matches, in one request", async () => {
    const { fn, calls } = serving(good);
    const bytes = await fetchVerified(BASE, file, fn);
    expect(new Uint8Array(bytes)).toEqual(good);
    expect(calls).toEqual([{ url: `${BASE}det.onnx`, cache: "default" }]);
  });

  it("refetches once past the cache and accepts a good second copy", async () => {
    const altered = good.slice();
    altered[0] ^= 1;
    const { fn, calls } = serving(altered, good);
    await expect(fetchVerified(BASE, file, fn)).resolves.toBeDefined();
    expect(calls.map((c) => c.cache)).toEqual(["default", "reload"]);
  });

  it("refuses altered bytes with ModelIntegrityError after the retry", async () => {
    const altered = good.slice();
    altered[3] ^= 0x40;
    const { fn, calls } = serving(altered);
    await expect(fetchVerified(BASE, file, fn)).rejects.toBeInstanceOf(ModelIntegrityError);
    expect(calls).toHaveLength(2);
  });

  it("reports bytes as each chunk arrives, from 0 again on the retry", async () => {
    const altered = good.slice();
    altered[0] ^= 1;
    const chunked = (body: Uint8Array) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(body.slice(0, 5));
            c.enqueue(body.slice(5));
            c.close();
          },
        }),
      );
    const bodies = [altered, good];
    const fn = (async () => chunked(bodies.shift()!)) as unknown as typeof fetch;
    const seen: number[] = [];
    const bytes = await fetchVerified(BASE, file, fn, (n) => seen.push(n));
    expect(new Uint8Array(bytes)).toEqual(good);
    expect(seen).toEqual([0, 5, good.length, 0, 5, good.length]);
  });

  it("fails on an HTTP error without checking anything", async () => {
    const fn = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
    await expect(fetchVerified(BASE, file, fn)).rejects.toThrow(/404/);
  });
});

describe("output shape checks", () => {
  it("accepts a detector map the size of its input and refuses any other", () => {
    expect(() => checkDetectorOutput([1, 1, 64, 96], 64 * 96, 96, 64)).not.toThrow();
    expect(() => checkDetectorOutput([1, 1, 96, 64], 64 * 96, 96, 64)).toThrow(ModelShapeError);
    expect(() => checkDetectorOutput([1, 1, 64, 96], 100, 96, 64)).toThrow(ModelShapeError);
  });

  it("requires one recogniser column per character class", () => {
    expect(() => checkRecogniserOutput([1, 30, 758], 30 * 758, 758)).not.toThrow();
    expect(() => checkRecogniserOutput([1, 30, 757], 30 * 757, 758)).toThrow(ModelShapeError);
    expect(() => checkRecogniserOutput([30, 758], 30 * 758, 758)).toThrow(ModelShapeError);
  });
});
