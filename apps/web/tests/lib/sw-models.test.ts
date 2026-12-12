import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { DOC_CORNER_LEAN, SUMOOCR_TINY } from "@receipt-ocr/ocr-local";
import { describe, expect, it, vi } from "vitest";

// Runs the real public/sw.js's model cache against a fake worker scope.
const source = readFileSync(path.join(import.meta.dirname, "../../public/sw.js"), "utf8");
const ORIGIN = "https://app.test";
const MODEL = `${DOC_CORNER_LEAN.baseUrl}${DOC_CORNER_LEAN.file.name}`;
const WASM = "/_next/static/media/ort-wasm-simd-threaded.0a1b2c3d.wasm";

type Handler = (event: Record<string, unknown>) => void;

/** `storing` holds every cache.put until it resolves, so a test can look before the store ends. */
function loadWorker(
  network: (url: string) => Response,
  storing: Promise<void> = Promise.resolve(),
) {
  const stores = new Map<string, Map<string, Response>>();
  const store = (name: string) => {
    const found = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, found);
    return found;
  };
  const caches = {
    has: async (name: string) => stores.has(name),
    delete: async (name: string) => stores.delete(name),
    keys: async () => [...stores.keys()],
    match: async () => undefined,
    open: async (name: string) => {
      const entries = store(name);
      return {
        put: async (url: string, response: Response) => {
          await storing;
          entries.set(url, response);
        },
        keys: async () => [...entries.keys()].map((url) => new Request(url)),
        match: async (url: string) => entries.get(url)?.clone(),
        delete: async (key: Request) => entries.delete(key.url),
      };
    },
  };
  const fetch = vi.fn(async (request: Request) => network(request.url));
  const handlers: Record<string, Handler> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => (handlers[type] = handler),
    registration: {},
    clients: { claim: async () => {} },
  };
  vm.runInNewContext(source, {
    self,
    caches,
    fetch,
    URL,
    Request,
    Response,
    Date,
    Number,
    Promise,
  });
  const background: Promise<unknown>[] = [];
  /** The response the page gets, without waiting for the copy to be stored. */
  const raw = async (pathname: string, cache: RequestCache = "default") => {
    let response: Promise<Response> | undefined;
    const request = new Request(`${ORIGIN}${pathname}`, { cache });
    handlers.fetch!({
      request,
      respondWith: (r: Promise<Response>) => (response = r),
      waitUntil: (p: Promise<unknown>) => background.push(p),
    });
    return response ? await response : undefined;
  };
  const get = async (pathname: string, cache: RequestCache = "default") => {
    const answer = await raw(pathname, cache);
    await Promise.all(background.splice(0));
    return answer;
  };
  const activate = async () => {
    let done: Promise<unknown> | undefined;
    handlers.activate!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  return { stores, fetch, get, raw, activate, background };
}

const serve = (url: string) =>
  new Response(`bytes of ${new URL(url).pathname}`, {
    status: 200,
    headers: url.endsWith(".wasm") ? { "content-type": "application/wasm" } : {},
  });
const modelCache = (worker: ReturnType<typeof loadWorker>) =>
  [...worker.stores.entries()].find(([name]) => name.startsWith("receiptocr-models-"))?.[1];

describe("public/sw.js model cache", () => {
  it("lists every on-device model file the app serves", () => {
    const files = [
      `${DOC_CORNER_LEAN.baseUrl}${DOC_CORNER_LEAN.file.name}`,
      ...Object.values(SUMOOCR_TINY.files).map((f) => `${SUMOOCR_TINY.baseUrl}${f.name}`),
    ];
    for (const file of files) expect(source).toContain(`"${file}"`);
  });

  it("serves a model file from the network once, then from the cache", async () => {
    const worker = loadWorker(serve);
    expect(await (await worker.get(MODEL))!.text()).toBe(`bytes of ${MODEL}`);
    expect(await (await worker.get(MODEL))!.text()).toBe(`bytes of ${MODEL}`);
    expect(worker.fetch).toHaveBeenCalledTimes(1);
  });

  it("answers from the network before the copy is stored", async () => {
    let open!: () => void;
    const storing = new Promise<void>((resolve) => (open = resolve));
    const worker = loadWorker(serve, storing);
    const response = await worker.raw(MODEL);
    expect(await response!.text()).toBe(`bytes of ${MODEL}`);
    expect(modelCache(worker)?.size ?? 0).toBe(0);
    open();
    await Promise.all(worker.background);
    expect(modelCache(worker)?.size).toBe(1);
  });

  it("goes to the network for a reload, and keeps what it gets", async () => {
    let version = 1;
    const worker = loadWorker((url) => new Response(`${url} v${version}`, { status: 200 }));
    await worker.get(MODEL);
    version = 2;
    expect(await (await worker.get(MODEL, "reload"))!.text()).toContain("v2");
    expect(await (await worker.get(MODEL))!.text()).toContain("v2");
  });

  it("keeps one runtime binary: storing a new hash drops the old one", async () => {
    const worker = loadWorker(serve);
    await worker.get(WASM);
    await worker.get(WASM.replace("0a1b2c3d", "9f8e7d6c"));
    expect([...modelCache(worker)!.keys()]).toEqual([
      `${ORIGIN}${WASM.replace("0a1b2c3d", "9f8e7d6c")}`,
    ]);
  });

  it("keeps a runtime binary only when it is served as application/wasm", async () => {
    const worker = loadWorker(
      () => new Response("not wasm", { status: 200, headers: { "content-type": "text/html" } }),
    );
    expect((await worker.get(WASM))!.status).toBe(200);
    expect(modelCache(worker)?.size ?? 0).toBe(0);
  });

  it("drops model files this version no longer lists when it activates", async () => {
    const worker = loadWorker(serve);
    await worker.get(MODEL);
    modelCache(worker)!.set(`${ORIGIN}/ocr/old-model-0.1.0/model.onnx`, serve(`${ORIGIN}/x`));
    await worker.activate();
    expect([...modelCache(worker)!.keys()]).toEqual([`${ORIGIN}${MODEL}`]);
  });

  it("does not store failed responses or files outside the list", async () => {
    const worker = loadWorker(() => new Response("missing", { status: 404 }));
    expect((await worker.get(MODEL))!.status).toBe(404);
    expect(modelCache(worker)?.size ?? 0).toBe(0);
    expect(await worker.get("/ocr/unknown/model.onnx")).toBeUndefined();
  });
});
