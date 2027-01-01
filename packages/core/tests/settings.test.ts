import { ConfigProvider, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { OCR_MODELS } from "@receipt-ocr/ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeChain } from "../src/ocr";
import { DEFAULT_PLANS, MAX_BATCH, MAX_STORAGE_BYTES, MB } from "../src/plans";
import { DbError } from "../src/errors";
import { Db } from "../src/services";
import {
  DEFAULT_OCR_MODELS,
  ocrRoutingSchema,
  planTableSchema,
  providerAvailability,
  Settings,
  storedOcrRoutingSchema,
  storedPlanTableSchema,
} from "../src/settings";

const policy = { workspaces: 3, receiptsPerDay: 20, receiptsPerMinute: 10, batchMax: 10 };

describe("planTableSchema", () => {
  it("accepts the defaults", () => {
    expect(planTableSchema.safeParse(DEFAULT_PLANS).success).toBe(true);
  });

  it("rejects a per-minute limit above the daily one", () => {
    const result = planTableSchema.safeParse({
      free: { ...policy, receiptsPerMinute: 21 },
      pro: policy,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/per-minute/);
  });

  it("rejects zero, fractions and a missing plan", () => {
    expect(
      planTableSchema.safeParse({ free: { ...policy, workspaces: 0 }, pro: policy }).success,
    ).toBe(false);
    expect(
      planTableSchema.safeParse({ free: { ...policy, receiptsPerDay: 1.5 }, pro: policy }).success,
    ).toBe(false);
    expect(planTableSchema.safeParse({ free: policy }).success).toBe(false);
  });
});

describe("planTableSchema batchMax", () => {
  it("defaults a row saved before batchMax existed to 10", () => {
    const old = { workspaces: 3, receiptsPerDay: 20, receiptsPerMinute: 10 };
    const result = planTableSchema.parse({ free: old, pro: old });
    expect(result.free.batchMax).toBe(10);
    expect(result.pro.batchMax).toBe(10);
  });

  it(`accepts 1 to ${MAX_BATCH} and rejects values outside that range`, () => {
    expect(MAX_BATCH).toBe(20);
    for (const batchMax of [1, 20]) {
      expect(
        planTableSchema.safeParse({ free: { ...policy, batchMax }, pro: policy }).success,
      ).toBe(true);
    }
    for (const batchMax of [0, 21, 50, 2.5]) {
      expect(
        planTableSchema.safeParse({ free: { ...policy, batchMax }, pro: policy }).success,
      ).toBe(false);
    }
  });
});

describe("storedPlanTableSchema", () => {
  it("clamps a stored batchMax over the cap and keeps the other limits", () => {
    const stored = {
      free: { ...policy, receiptsPerDay: 12, batchMax: 50 },
      pro: { ...policy, batchMax: 15 },
    };
    expect(planTableSchema.safeParse(stored).success).toBe(false);
    const read = storedPlanTableSchema.parse(stored);
    expect(read.free).toEqual({
      ...policy,
      receiptsPerDay: 12,
      batchMax: MAX_BATCH,
      scope: DEFAULT_PLANS.free.scope,
      receiptsPerMonth: DEFAULT_PLANS.free.receiptsPerMonth,
      poolPerDay: DEFAULT_PLANS.free.poolPerDay,
      membersPerWorkspace: DEFAULT_PLANS.free.membersPerWorkspace,
      storageBytes: DEFAULT_PLANS.free.storageBytes,
    });
    expect(read.pro.batchMax).toBe(15);
  });

  it("gives a row saved before the monthly and pool limits each plan's own defaults", () => {
    const read = storedPlanTableSchema.parse({ free: policy, pro: policy });
    expect(read.free).toMatchObject({ scope: "workspace", receiptsPerMonth: 50, poolPerDay: 300 });
    expect(read.pro).toMatchObject({ scope: "workspace", receiptsPerMonth: 500, poolPerDay: null });
  });

  it("takes the scope from the code defaults, whatever a stored row says", () => {
    const read = storedPlanTableSchema.parse({
      free: { ...policy, scope: "user" },
      pro: { ...policy, scope: "anything" },
    });
    expect(read.free.scope).toBe(DEFAULT_PLANS.free.scope);
    expect(read.pro.scope).toBe(DEFAULT_PLANS.pro.scope);
  });

  it("gives a row saved before the member limit each plan's own default, and keeps a saved one", () => {
    const read = storedPlanTableSchema.parse({ free: policy, pro: policy });
    expect(read.free.membersPerWorkspace).toBe(2);
    expect(read.pro.membersPerWorkspace).toBe(5);
    const saved = storedPlanTableSchema.parse({
      free: { ...policy, membersPerWorkspace: 5 },
      pro: policy,
    });
    expect(saved.free.membersPerWorkspace).toBe(5);
    expect(
      planTableSchema.safeParse({ free: { ...policy, membersPerWorkspace: 0 }, pro: policy })
        .success,
    ).toBe(false);
  });

  it("gives a row saved before storage each plan's own cap, and bounds a saved one", () => {
    const read = storedPlanTableSchema.parse({ free: policy, pro: policy });
    expect(read.free.storageBytes).toBe(100_000_000);
    expect(read.pro.storageBytes).toBe(5_000_000_000);
    const saved = planTableSchema.parse({
      free: { ...policy, storageBytes: 250 * MB },
      pro: policy,
    });
    expect(saved.free.storageBytes).toBe(250_000_000);
    for (const storageBytes of [0, MB - 1, MAX_STORAGE_BYTES + 1, 1.5 * MB + 0.5]) {
      expect(
        planTableSchema.safeParse({ free: { ...policy, storageBytes }, pro: policy }).success,
      ).toBe(false);
    }
  });

  it("keeps a saved null (no limit) and refuses a day above the month", () => {
    const pro = { ...policy, receiptsPerMonth: null, poolPerDay: null };
    expect(storedPlanTableSchema.parse({ free: policy, pro }).pro.receiptsPerMonth).toBeNull();
    const result = planTableSchema.safeParse({
      free: policy,
      pro: { ...policy, receiptsPerDay: 600, receiptsPerMonth: 500 },
    });
    expect(result.success).toBe(false);
  });

  it("still rejects a batchMax that isn't a positive whole number", () => {
    for (const batchMax of [0, 2.5, "10"]) {
      expect(
        storedPlanTableSchema.safeParse({ free: { ...policy, batchMax }, pro: policy }).success,
      ).toBe(false);
    }
  });
});

describe("storedOcrRoutingSchema", () => {
  it("keeps a supported effort and still rejects an unknown model", () => {
    const step = { model: "openai:gpt-6-luna", enabled: true, effort: "low" };
    const ok = storedOcrRoutingSchema.parse({ chain: [step] });
    expect((ok.chain[0] as { effort?: string }).effort).toBe("low");
    expect(
      storedOcrRoutingSchema.safeParse({ chain: [{ ...step, model: "openai:made-up" }] }).success,
    ).toBe(false);
  });
});

describe("ocrRoutingSchema", () => {
  const step = { model: "google:gemini-3.8-flash", enabled: true };

  it("fills in the default step timeout", () => {
    const result = ocrRoutingSchema.parse({ chain: [step] });
    expect(result.chain[0]?.timeoutMs).toBe(30_000);
  });

  it("rejects models off the allowlist, duplicates and an empty chain", () => {
    expect(
      ocrRoutingSchema.safeParse({ chain: [{ ...step, model: "google:made-up" }] }).success,
    ).toBe(false);
    expect(ocrRoutingSchema.safeParse({ chain: [step, step] }).success).toBe(false);
    expect(ocrRoutingSchema.safeParse({ chain: [] }).success).toBe(false);
  });

  describe("effort", () => {
    const withEffort = (model: string, effort?: string) =>
      ocrRoutingSchema.safeParse({ chain: [{ model, enabled: true, effort }] });

    it("is optional: a chain saved before it existed still parses, and unset stays unset", () => {
      const result = ocrRoutingSchema.parse({ chain: [step] });
      expect(result.chain[0]).not.toHaveProperty("effort");
    });

    it.each([
      ["anthropic:claude-haiku-5-5", "high"],
      ["anthropic:claude-opus-5-5", "medium"],
      ["google:gemini-3.8-flash", "high"],
      ["google:gemini-3.5-flash-lite", "minimal"],
      ["openai:gpt-6-luna", "none"],
      ["openai:gpt-6.1-terra", "high"],
      ["groq:qwen/qwen3.8-27b", "none"],
    ])("accepts %s at %s", (model, effort) => {
      const result = withEffort(model, effort);
      expect(result.success && result.data.chain[0]?.effort).toBe(effort);
    });

    it.each([
      ["anthropic:claude-sonnet-5-5", "none"],
      ["anthropic:claude-sonnet-5-5", "minimal"],
      ["google:gemini-3.8-flash", "minimal"],
      ["google:gemini-3.8-flash", "xhigh"],
      ["anthropic:claude-opus-5-5", "xhigh"],
      ["anthropic:claude-opus-5-5", "max"],
      ["openai:gpt-6.1-terra", "xhigh"],
      ["openai:gpt-6-luna", "max"],
      ["openai:gpt-6-luna", "minimal"],
      ["groq:qwen/qwen3.8-27b", "low"],
      ["google:gemini-3.8-flash", "HIGH"],
    ])("rejects %s at %s, naming what it takes", (model, effort) => {
      const result = withEffort(model, effort);
      expect(result.success).toBe(false);
      expect(!result.success && result.error.issues[0]?.message).toMatch(/doesn't support effort/);
    });

    it("rejects an effort on a model with no setting", () => {
      const result = withEffort("fixture", "low");
      expect(result.success).toBe(false);
      expect(!result.success && result.error.issues[0]?.message).toMatch(/no effort setting/);
    });
  });

  it("bounds the step timeout", () => {
    expect(ocrRoutingSchema.safeParse({ chain: [{ ...step, timeoutMs: 1_000 }] }).success).toBe(
      false,
    );
  });
});

/** Settings over a database with no saved rows; a write would fail the test. */
const settingsWith = (env: Record<string, string>, rows: unknown[] = []) => {
  const db = Layer.succeed(Db, {
    client: {
      transaction: () => Promise.reject(new Error("unexpected write")),
    } as never,
    use: () => Effect.succeed(rows as never),
  });
  return <A, E>(program: Effect.Effect<A, E, Settings>) =>
    Effect.runPromiseExit(
      program.pipe(
        Effect.provide(Settings.Live.pipe(Layer.provide(db))),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true }),
        ),
      ),
    );
};

const actor = { actor: { id: "a", email: "a@example.com" } };

describe("providerAvailability", () => {
  const availability = (env: Record<string, string>) =>
    Effect.runPromise(
      providerAvailability.pipe(
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true }),
        ),
      ),
    );

  it("marks each provider available from its own key env var", async () => {
    expect(await availability({ ANTHROPIC_API_KEY: "k" })).toEqual({
      google: false,
      anthropic: true,
      groq: false,
      openai: false,
      fixture: false,
    });
    expect(
      await availability({ GOOGLE_GENERATIVE_AI_API_KEY: "k", ANTHROPIC_API_KEY: " " }),
    ).toEqual({ google: true, anthropic: false, groq: false, openai: false, fixture: false });
    expect(await availability({ OCR_PROVIDER: "fixture" })).toEqual({
      google: false,
      anthropic: false,
      groq: false,
      openai: false,
      fixture: true,
    });
    expect(await availability({ GROQ_API_KEY: "k" })).toMatchObject({ groq: true, google: false });
    expect(await availability({ OPENAI_API_KEY: "k" })).toMatchObject({
      openai: true,
      groq: false,
    });
  });
});

describe("Settings with a saved row that can't be read", () => {
  const badPlans = { free: { ...policy, receiptsPerDay: "5" }, pro: policy };
  const row = (key: string, value: unknown) => ({
    key,
    value,
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    updatedBy: "a",
  });
  /** Settings over rows a test can change between reads, past the 30 s cache. */
  const changing = (rows: { current: unknown[] | Error }) => {
    const db = Layer.succeed(Db, {
      client: {} as never,
      use: () =>
        rows.current instanceof Error
          ? Effect.fail(new DbError({ message: "down", cause: rows.current }))
          : Effect.succeed(rows.current as never),
    });
    const runtime = ManagedRuntime.make(Settings.Live.pipe(Layer.provide(db)));
    return async (laterMs = 31_000) => {
      vi.setSystemTime(Date.now() + laterMs);
      return runtime.runPromise(Effect.flatMap(Settings, (s) => s.get));
    };
  };
  const errorLines = () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    return () => spy.mock.calls.map(([line]) => JSON.parse(String(line)));
  };

  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("uses the default limits in a new process, and says so at error level without the values", async () => {
    const lines = errorLines();
    const snapshot = await changing({ current: [row("plans", badPlans)] })();
    expect(snapshot.plans).toEqual(DEFAULT_PLANS);
    expect(snapshot.unreadable).toEqual({ plans: "defaults" });
    expect(snapshot.saved.plans?.updatedBy).toBe("a");
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toMatchObject({
      level: "error",
      event: "settings.invalid_row",
      kind: "plans",
      settings: { source: "defaults", invalid_paths: ["free.receiptsPerDay"] },
    });
    expect(lines()[0]).not.toHaveProperty("dropped_fields");
  });

  it("is logged once per key and cache period, however many requests read the settings", async () => {
    const lines = errorLines();
    const get = changing({ current: [row("plans", badPlans), row("ocr", { chain: [] })] });
    await Promise.all(Array.from({ length: 50 }, () => get(0)));
    await get(29_000);
    expect(lines().map((line) => line.kind)).toEqual(["plans", "ocr"]);
    await get(1_001);
    expect(lines()).toHaveLength(4);
  });

  it("keeps the last limits this process read, then reads a repaired row again", async () => {
    errorLines();
    const lowered = { free: { ...policy, receiptsPerDay: 12 }, pro: policy };
    const rows = { current: [row("plans", lowered)] };
    const get = changing(rows);
    expect((await get()).unreadable).toEqual({});
    rows.current = [row("plans", badPlans)];
    const broken = await get();
    expect(broken.plans.free.receiptsPerDay).toBe(12);
    expect(broken.unreadable).toEqual({ plans: "last_read" });
    rows.current = [row("plans", { ...lowered, free: { ...policy, receiptsPerDay: 11 } })];
    const repaired = await get();
    expect(repaired.plans.free.receiptsPerDay).toBe(11);
    expect(repaired.unreadable).toEqual({});
  });

  it("keeps the last values read while the database can't be", async () => {
    errorLines();
    const off = { model: "anthropic:claude-haiku-5-5", enabled: false, timeoutMs: 30_000 };
    const on = { model: "google:gemini-3.8-flash", enabled: true, timeoutMs: 30_000 };
    const rows: { current: unknown[] | Error } = { current: [row("ocr", { chain: [off, on] })] };
    const get = changing(rows);
    await get();
    rows.current = new Error("down");
    expect((await get()).ocr.chain).toEqual([off, on]);
  });

  it("never turns a disabled model back on while another saved step can still be read", async () => {
    const lines = errorLines();
    const off = { model: "anthropic:claude-haiku-5-5", enabled: false, timeoutMs: 30_000 };
    const on = { model: "google:gemini-3.8-flash", enabled: true, timeoutMs: 30_000 };
    const retired = { model: "google:gemini-3.7-flash", enabled: true, timeoutMs: 30_000 };
    const snapshot = await changing({ current: [row("ocr", { chain: [retired, off, on] })] })();
    expect(snapshot.ocr.chain).toEqual([off, on]);
    expect(snapshot.unreadable).toEqual({ ocr: "readable_steps" });
    expect(lines()[0]).toMatchObject({
      kind: "ocr",
      settings: { source: "readable_steps", invalid_paths: ["chain.0.model"] },
    });
  });

  it("uses the default models when no saved step that is on can be read, except those turned off", async () => {
    errorLines();
    // The step itself is unreadable (its timeout), but it still says the model is off.
    const off = { model: DEFAULT_OCR_MODELS[0], enabled: false, timeoutMs: 1 };
    for (const [value, on] of [
      [null, DEFAULT_OCR_MODELS],
      [{ chain: [] }, DEFAULT_OCR_MODELS],
      [{ chain: [off, { model: "x", enabled: true }] }, DEFAULT_OCR_MODELS.slice(1)],
    ] as const) {
      const snapshot = await changing({ current: [row("ocr", value)] })();
      expect(snapshot.ocr.chain.filter((s) => s.enabled).map((s) => s.model)).toEqual(on);
      expect(snapshot.unreadable).toEqual({ ocr: "defaults" });
    }
  });

  it("keeps original photos only while the saved row says so", async () => {
    errorLines();
    const rows: { current: unknown[] | Error } = { current: [] };
    const get = changing(rows);
    expect((await get()).originals).toEqual({ keep: "off" });
    rows.current = [row("originals", { keep: "everyone" })];
    expect((await get()).originals).toEqual({ keep: "everyone" });
    // Unlike the other settings, the last value read is never carried over.
    rows.current = [row("originals", { keep: "all" })];
    const unreadable = await get();
    expect(unreadable.originals).toEqual({ keep: "off" });
    expect(unreadable.unreadable).toEqual({ originals: "defaults" });
    rows.current = [row("originals", { keep: "everyone" })];
    await get();
    rows.current = new Error("down");
    expect((await get()).originals).toEqual({ keep: "off" });
  });

  it("reads rows as they are saved today: a new field needs a default, or every saved row breaks", () => {
    const plan = {
      workspaces: 1,
      membersPerWorkspace: 2,
      receiptsPerDay: 5,
      receiptsPerMonth: 50,
      poolPerDay: 300,
      receiptsPerMinute: 5,
      batchMax: 10,
      storageBytes: 100_000_000,
    };
    expect(storedPlanTableSchema.safeParse({ free: plan, pro: plan }).success).toBe(true);
    const step = { model: "google:gemini-3.8-flash", enabled: true, timeoutMs: 30_000 };
    expect(storedOcrRoutingSchema.safeParse({ chain: [step] }).success).toBe(true);
  });
});

describe("Settings", () => {
  it("defaults the chain to Haiku, Flash-Lite, then Qwen on Groq, ignoring GEMINI_MODEL", async () => {
    const run = settingsWith({ GEMINI_MODEL: "gemini-3.8-flash" });
    const exit = await run(Effect.flatMap(Settings, (s) => s.ocr));
    expect(Exit.isSuccess(exit) && exit.value.chain.map((s) => s.model)).toEqual([
      "anthropic:claude-haiku-5-5",
      "google:gemini-3.5-flash-lite",
      "groq:qwen/qwen3.8-27b",
    ]);
    expect(Exit.isSuccess(exit) && exit.value.chain.every((s) => s.effort === undefined)).toBe(
      true,
    );
  });

  it("uses only the offline fixture when OCR_PROVIDER=fixture", async () => {
    const run = settingsWith({ OCR_PROVIDER: "fixture" });
    const exit = await run(Effect.flatMap(Settings, (s) => s.ocr));
    expect(Exit.isSuccess(exit) && exit.value.chain.map((s) => s.model)).toEqual(["fixture"]);
  });

  it("skips default steps whose provider has no key, leaving the rest to run", async () => {
    const chainFor = async (env: Record<string, string>) => {
      const exit = await settingsWith(env)(
        Effect.gen(function* () {
          const routing = yield* (yield* Settings).ocr;
          return activeChain(routing, yield* providerAvailability).map((s) => s.model);
        }),
      );
      return Exit.isSuccess(exit) ? exit.value : exit;
    };
    expect(await chainFor({ ANTHROPIC_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" })).toEqual([
      "anthropic:claude-haiku-5-5",
      "google:gemini-3.5-flash-lite",
    ]);
    expect(await chainFor({ GOOGLE_GENERATIVE_AI_API_KEY: "k", GROQ_API_KEY: "k" })).toEqual([
      "google:gemini-3.5-flash-lite",
      "groq:qwen/qwen3.8-27b",
    ]);
    expect(await chainFor({})).toEqual([]);
  });

  it("ignores a saved chain naming a model that is no longer offered", async () => {
    const saved = {
      key: "ocr",
      value: { chain: [{ model: "google:gemini-3.7-flash", enabled: true, timeoutMs: 30_000 }] },
      updatedAt: new Date(),
      updatedBy: "a",
    };
    const run = settingsWith({ GEMINI_MODEL: "gemini-3.8-flash" }, [saved]);
    const exit = await run(Effect.flatMap(Settings, (s) => s.ocr));
    expect(Exit.isSuccess(exit) && exit.value.chain.map((s) => s.model)).toEqual([
      "anthropic:claude-haiku-5-5",
      "google:gemini-3.5-flash-lite",
      "groq:qwen/qwen3.8-27b",
    ]);
  });

  it("keeps a saved chain whose effort the model no longer lists, dropping just that effort", async () => {
    const model = OCR_MODELS.find((m) => m.id === "google:gemini-3.8-flash")!;
    const original = model.effort!;
    const step = { model: model.id, enabled: true, timeoutMs: 20_000, effort: "high" };
    const other = { model: "anthropic:claude-sonnet-5-5", enabled: true, timeoutMs: 30_000 };
    const row = {
      key: "ocr",
      value: { chain: [other, step] },
      updatedAt: new Date(),
      updatedBy: "a",
    };
    // The save was valid when it was made.
    expect(ocrRoutingSchema.safeParse(row.value).success).toBe(true);
    try {
      (model as { effort: typeof original }).effort = { ...original, values: ["low", "medium"] };
      expect(ocrRoutingSchema.safeParse(row.value).success).toBe(false);
      const exit = await settingsWith({}, [row])(Effect.flatMap(Settings, (s) => s.ocr));
      expect(Exit.isSuccess(exit) && exit.value.chain).toEqual([
        other,
        { model: model.id, enabled: true, timeoutMs: 20_000 },
      ]);
    } finally {
      (model as { effort: typeof original }).effort = original;
    }
  });

  it("saves batchMax and records the change in the audit log", async () => {
    const writes: { values: Record<string, unknown> }[] = [];
    const insert = () => ({
      values: (values: Record<string, unknown>) => {
        writes.push({ values });
        return Object.assign(Promise.resolve(), { onConflictDoUpdate: () => Promise.resolve() });
      },
    });
    const select = () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) });
    const tx = { select, insert };
    const db = Layer.succeed(Db, {
      client: { transaction: (body: (t: unknown) => Promise<unknown>) => body(tx) } as never,
      use: () => Effect.succeed([] as never),
    });
    const table = { free: { ...policy, batchMax: 20 }, pro: { ...policy, batchMax: 15 } };
    const exit = await Effect.runPromiseExit(
      Effect.flatMap(Settings, (s) => s.save("plans", table, actor)).pipe(
        Effect.provide(Settings.Live.pipe(Layer.provide(db))),
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord({})),
      ),
    );
    expect(Exit.isSuccess(exit) && exit.value.next.free.batchMax).toBe(20);
    expect(Exit.isSuccess(exit) && exit.value.previous).toEqual(DEFAULT_PLANS);
    const [setting, audit] = writes;
    expect(setting?.values).toMatchObject({ key: "plans", value: table, updatedBy: "a" });
    expect(audit?.values).toMatchObject({
      actorId: "a",
      action: "settings.plans",
      targetId: "plans",
      metadata: { from: DEFAULT_PLANS, to: table },
    });
    expect(writes).toHaveLength(2);
  });

  it("reads a saved row with batchMax over the cap as the cap, keeping its other limits", async () => {
    const saved = {
      key: "plans",
      value: { free: { ...policy, receiptsPerDay: 12, batchMax: 50 }, pro: policy },
      updatedAt: new Date(),
      updatedBy: "a",
    };
    const run = settingsWith({}, [saved]);
    const exit = await run(Effect.flatMap(Settings, (s) => s.plans));
    expect(Exit.isSuccess(exit) && exit.value.free).toEqual({
      ...policy,
      receiptsPerDay: 12,
      batchMax: MAX_BATCH,
      scope: DEFAULT_PLANS.free.scope,
      receiptsPerMonth: DEFAULT_PLANS.free.receiptsPerMonth,
      poolPerDay: DEFAULT_PLANS.free.poolPerDay,
      membersPerWorkspace: DEFAULT_PLANS.free.membersPerWorkspace,
      storageBytes: DEFAULT_PLANS.free.storageBytes,
    });
  });

  it("refuses an unknown audience for original photos without writing", async () => {
    const exit = await settingsWith({})(
      Effect.flatMap(Settings, (s) => s.save("originals", { keep: "some" }, actor)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("Choose whose original photos to keep.");
  });

  it("refuses a batchMax over the cap without writing", async () => {
    const run = settingsWith({});
    const exit = await run(
      Effect.flatMap(Settings, (s) =>
        s.save("plans", { free: { ...policy, batchMax: MAX_BATCH + 1 }, pro: policy }, actor),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("InvalidInput");
  });

  it("refuses invalid plan limits before touching the database", async () => {
    const run = settingsWith({});
    const exit = await run(
      Effect.flatMap(Settings, (s) =>
        s.save("plans", { free: { ...policy, receiptsPerMinute: 500 }, pro: policy }, actor),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("InvalidInput");
  });

  it("refuses a chain with every model turned off", async () => {
    const run = settingsWith({ OCR_PROVIDER: "fixture" });
    const exit = await run(
      Effect.flatMap(Settings, (s) =>
        s.save("ocr", { chain: [{ model: "fixture", enabled: false }] }, actor),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain(
      "Turn on at least one model",
    );
  });

  it("refuses to turn on a Claude model without ANTHROPIC_API_KEY", async () => {
    const run = settingsWith({ GOOGLE_GENERATIVE_AI_API_KEY: "k" });
    const exit = await run(
      Effect.flatMap(Settings, (s) =>
        s.save("ocr", { chain: [{ model: "anthropic:claude-haiku-5-5", enabled: true }] }, actor),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain(
      "Claude Haiku 5.5 has no API key",
    );
  });

  it("refuses to turn on a model whose provider has no key", async () => {
    const run = settingsWith({});
    const exit = await run(
      Effect.flatMap(Settings, (s) =>
        s.save("ocr", { chain: [{ model: "google:gemini-3.8-flash", enabled: true }] }, actor),
      ),
    );
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("no API key");
  });
});
