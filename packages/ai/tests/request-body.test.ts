// The whole request for one offered model per provider, so an AI SDK update that adds, drops or
// renames a field shows up as a diff. fetch is mocked: nothing reaches the network.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { extractReceipt, type ModelId } from "../src/extract";

const MODELS: ModelId[] = [
  "google:gemini-3.5-flash-lite",
  "anthropic:claude-haiku-5-5",
  "groq:qwen/qwen3.8-27b",
  "openai:gpt-6-luna",
];
const keys = { google: "test", anthropic: "test", groq: "test", openai: "test" };
const file = { data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mediaType: "image/jpeg" };

const hash = (value: unknown) =>
  `sha256 ${createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12)}`;

/** The JSON schema and the rules are long: a hash is enough to show that one changed. */
const shorten = (key: string, value: unknown) =>
  key === "schema" ||
  key === "responseJsonSchema" ||
  (typeof value === "string" && value.length > 200)
    ? hash(value)
    : value;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-02T12:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(MODELS)("the request to %s is unchanged", async (model) => {
  const fetch = vi.fn(
    async (_url: string, _init: RequestInit) => new Response("{}", { status: 400 }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(extractReceipt({ model, keys, file, maxRetries: 0 })).rejects.toThrow();
  const [url, init] = fetch.mock.calls[0]!;
  expect({ url, body: JSON.parse(String(init.body), shorten) }).toMatchSnapshot();
});
