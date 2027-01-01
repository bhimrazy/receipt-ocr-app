import { Cause, Effect, Exit, ManagedRuntime, Option } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { backupDispatchConfigured } from "../src/backups/dispatch";
import { loadBackupBucketConfig } from "../src/backups/bucket";
import { loadCheckoutConfig, loadPaddleConfig, loadProPriceIds } from "../src/billing/service";
import {
  EnvConfigLive,
  loadDailyOcrCap,
  loadOrphanSweepDelete,
  loadStorageConfig,
} from "../src/config";
import { AppLayer, type AppServices } from "../src/index";
import { providerKeys } from "../src/ocr";
import { quotaGate } from "../src/quota";
import { providerAvailability } from "../src/settings";

/** Read through the app's own runtime, which decides how settings are found. Nothing connects. */
vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:1/none");
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
/** The typed error's tag; a crash has none, so it can't pass for a refusal. */
const tagOf = <E extends { readonly _tag: string }>(exit: Exit.Exit<unknown, E>) =>
  Exit.isFailure(exit)
    ? (Option.getOrNull(Cause.findErrorOption(exit.cause))?._tag ?? "crashed")
    : "succeeded";
const failure = async <A, E extends { readonly _tag: string }>(
  effect: Effect.Effect<A, E, AppServices>,
) => tagOf(await runtime.runPromiseExit(effect));

const set = (values: Record<string, string | undefined>) => {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
};

beforeAll(() => runtime.runPromise(Effect.void));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => runtime.dispose());

describe("OCR_DAILY_CAP", () => {
  const noUsage = {
    day: 0,
    month: 0,
    userMinute: 0,
    globalDay: 0,
    planDay: 0,
    elsewhere: { day: false, month: false },
  };
  /** Whether the first upload of the day is let through. */
  const uploads = async () => {
    const exit = await runtime.runPromiseExit(quotaGate({ perMinute: 10, perDay: 10 }));
    if (Exit.isFailure(exit)) return `refused: ${tagOf(exit)}`;
    const verdict = exit.value.decide(noUsage as never);
    return verdict.allowed ? "allowed" : `refused: ${verdict.window}`;
  };

  it("has no cap only when it is unset", async () => {
    set({ OCR_DAILY_CAP: undefined });
    expect(await run(loadDailyOcrCap)).toBeUndefined();
    expect(await uploads()).toBe("allowed");
  });

  it.each(["", " ", "\n"])("refuses uploads when it is blank (%j)", async (value) => {
    set({ OCR_DAILY_CAP: value });
    expect(await run(loadDailyOcrCap)).toBe(0);
    expect(await uploads()).toBe("refused: global");
  });

  it.each(["abc", "1.5", "1,000", "Infinity"])(
    "refuses uploads when it isn't a whole number (%j)",
    async (value) => {
      set({ OCR_DAILY_CAP: value });
      expect(await uploads()).toBe("refused: NotConfigured");
    },
  );

  it.each(["1000", " 1000", "1000 ", "1000\n"])(
    "takes spaces around the number (%j)",
    async (v) => {
      set({ OCR_DAILY_CAP: v });
      expect(await run(loadDailyOcrCap)).toBe(1000);
    },
  );

  it("is read on every check, so a change applies without a restart", async () => {
    set({ OCR_DAILY_CAP: "5" });
    expect(await run(loadDailyOcrCap)).toBe(5);
    set({ OCR_DAILY_CAP: "7" });
    expect(await run(loadDailyOcrCap)).toBe(7);
    set({ OCR_DAILY_CAP: undefined });
    expect(await run(loadDailyOcrCap)).toBeUndefined();
  });
});

describe("storage settings", () => {
  const storage = {
    S3_BUCKET: "receipts",
    S3_ACCESS_KEY_ID: "id",
    S3_SECRET_ACCESS_KEY: "secret",
    S3_ENDPOINT: undefined,
    S3_REGION: undefined,
    S3_FORCE_PATH_STYLE: undefined,
  };

  it("fills in what is unset", async () => {
    set(storage);
    expect(await run(loadStorageConfig)).toEqual({
      endpoint: undefined,
      region: "auto",
      bucket: "receipts",
      accessKeyId: "id",
      secretAccessKey: "secret",
      forcePathStyle: true,
    });
  });

  it.each(["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"])(
    "is not configured while %s is unset or blank",
    async (name) => {
      for (const value of [undefined, "", "  "]) {
        set({ ...storage, [name]: value });
        expect(await failure(loadStorageConfig)).toBe("NotConfigured");
      }
    },
  );

  it("treats a blank endpoint as unset, keeps a blank region, and refuses a blank or padded flag", async () => {
    set({ ...storage, S3_ENDPOINT: " ", S3_REGION: "" });
    expect(await run(loadStorageConfig)).toMatchObject({ endpoint: undefined, region: "" });
    for (const value of ["", "false\n", "TRUE"]) {
      set({ ...storage, S3_FORCE_PATH_STYLE: value });
      expect(await failure(loadStorageConfig)).toBe("NotConfigured");
    }
    set({ ...storage, S3_FORCE_PATH_STYLE: "false" });
    expect(await run(loadStorageConfig)).toMatchObject({ forcePathStyle: false });
  });

  it("keeps spaces and newlines in the values, as they were saved", async () => {
    set({ ...storage, S3_BUCKET: "receipts\n", S3_SECRET_ACCESS_KEY: " secret" });
    expect(await run(loadStorageConfig)).toMatchObject({
      bucket: "receipts\n",
      secretAccessKey: " secret",
    });
  });

  it("deletes orphans only when the switch is exactly 'true'", async () => {
    for (const value of [
      undefined,
      "",
      " true",
      "true\n",
      "TRUE",
      "y",
      "yes",
      "1",
      "on",
      "false",
    ]) {
      set({ STORAGE_ORPHAN_SWEEP_DELETE: value });
      expect(await run(loadOrphanSweepDelete)).toBe(false);
    }
    set({ STORAGE_ORPHAN_SWEEP_DELETE: "true" });
    expect(await run(loadOrphanSweepDelete)).toBe(true);
  });
});

describe("backup settings", () => {
  const backup = {
    BACKUP_S3_BUCKET: "backups",
    BACKUP_S3_ACCESS_KEY_ID: "id",
    BACKUP_S3_SECRET_ACCESS_KEY: "secret",
    BACKUP_S3_ENDPOINT: undefined,
    BACKUP_S3_REGION: undefined,
    BACKUP_S3_FORCE_PATH_STYLE: undefined,
  };

  it("needs the bucket and its keys, and refuses a blank endpoint instead of ignoring it", async () => {
    set(backup);
    expect(await run(loadBackupBucketConfig)).toMatchObject({ bucket: "backups", region: "auto" });
    set({ ...backup, BACKUP_S3_ENDPOINT: "" });
    expect(await failure(loadBackupBucketConfig)).toBe("NotConfigured");
    set({ ...backup, BACKUP_S3_BUCKET: " " });
    expect(await failure(loadBackupBucketConfig)).toBe("NotConfigured");
  });

  it("reads the bucket the same way outside the runtime, as the runner does", async () => {
    const read = () =>
      Effect.runPromiseExit(loadBackupBucketConfig.pipe(Effect.provide(EnvConfigLive)));
    set(backup);
    expect(await read()).toMatchObject({ value: { bucket: "backups", endpoint: undefined } });
    set({ ...backup, BACKUP_S3_ENDPOINT: "https://store.example" });
    expect(await read()).toMatchObject({ value: { endpoint: "https://store.example" } });
    set({ ...backup, BACKUP_S3_ENDPOINT: "" });
    expect(tagOf(await read())).toBe("NotConfigured");
  });

  it("can start a backup only with a token and an owner/name repository", async () => {
    const dispatch = { BACKUP_GITHUB_TOKEN: "t", BACKUP_GITHUB_REPOSITORY: "owner/name" };
    set(dispatch);
    expect(await run(backupDispatchConfigured)).toBe(true);
    for (const change of [
      { BACKUP_GITHUB_TOKEN: "" },
      { BACKUP_GITHUB_TOKEN: undefined },
      { BACKUP_GITHUB_REPOSITORY: "owner/name\n" },
      { BACKUP_GITHUB_REPOSITORY: "name" },
    ]) {
      set({ ...dispatch, ...change });
      expect(await run(backupDispatchConfigured)).toBe(false);
    }
  });
});

describe("billing and model settings", () => {
  const paddle = {
    PADDLE_ENV: "sandbox",
    NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: "test_token",
    PADDLE_PRICE_PRO_MONTHLY: "pri_month",
    PADDLE_PRICE_PRO_YEARLY: "pri_year",
    PADDLE_PRICE_PRO_LEGACY: undefined,
  };

  it("trims billing values, and turns the checkout off while one is blank", async () => {
    set({ ...paddle, PADDLE_ENV: "sandbox\n", PADDLE_PRICE_PRO_MONTHLY: " pri_month " });
    expect(await run(loadCheckoutConfig)).toMatchObject({ environment: "sandbox" });
    expect([...(await run(loadProPriceIds))]).toEqual(["pri_month", "pri_year"]);
    set({ ...paddle, NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: "" });
    expect(await run(loadCheckoutConfig)).toBeNull();
  });

  it("reads the server's billing settings outside the runtime, as the billing page does", async () => {
    const read = () => Effect.runPromiseExit(loadPaddleConfig.pipe(Effect.provide(EnvConfigLive)));
    const server = { ...paddle, PADDLE_API_KEY: "test_key", PADDLE_WEBHOOK_SECRET: "test_secret" };
    set(server);
    expect(await read()).toMatchObject({
      value: { _tag: "Some", value: { environment: "sandbox" } },
    });
    set({ ...server, PADDLE_WEBHOOK_SECRET: "" });
    expect(await read()).toMatchObject({ value: { _tag: "None" } });
  });

  it("trims a model key, and counts a blank one as missing", async () => {
    set({ GROQ_API_KEY: "key\n" });
    expect((await run(providerKeys)).groq).toBe("key");
    expect((await run(providerAvailability)).groq).toBe(true);
    for (const value of [undefined, "", " "]) {
      set({ GROQ_API_KEY: value });
      expect((await run(providerKeys)).groq).toBeUndefined();
      expect((await run(providerAvailability)).groq).toBe(false);
    }
  });
});
