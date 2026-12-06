import { ConfigProvider, Effect, Either, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackupDispatcher } from "../../src/backups/dispatch";

const config = (entries: Record<string, string>) =>
  Layer.setConfigProvider(ConfigProvider.fromMap(new Map(Object.entries(entries))));

const dispatch = (entries: Record<string, string>) =>
  Effect.runPromise(
    Effect.either(
      Effect.flatMap(BackupDispatcher, (d) => d.dispatch("run-1")).pipe(
        Effect.provide(BackupDispatcher.Live),
        Effect.provide(config(entries)),
      ),
    ),
  );

const configured = { BACKUP_GITHUB_TOKEN: "token", BACKUP_GITHUB_REPOSITORY: "owner/repo" };

afterEach(() => vi.unstubAllGlobals());

describe("BackupDispatcher.Live", () => {
  it("dispatches the workflow on main with the run id, and keeps the run's page", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ html_url: "https://github.com/owner/repo/actions/runs/1" }), {
          status: 200,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await dispatch(configured);
    expect(result).toEqual(
      Either.right({ runnerUrl: "https://github.com/owner/repo/actions/runs/1" }),
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://api.github.com/repos/owner/repo/actions/workflows/db-backup.yml/dispatches",
    );
    expect(JSON.parse(init.body as string)).toMatchObject({
      ref: "main",
      inputs: { backup_run_id: "run-1" },
    });
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer token");
  });

  it("accepts a 204 without the run's page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    expect(await dispatch(configured)).toEqual(Either.right({ runnerUrl: null }));
  });

  it("fails with the status when GitHub refuses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 })),
    );
    const result = await dispatch(configured);
    expect(Either.isLeft(result) && result.left).toMatchObject({
      _tag: "BackupDispatchError",
      kind: "http-403",
    });
  });

  it("is not configured without a valid repository", async () => {
    const result = await dispatch({ ...configured, BACKUP_GITHUB_REPOSITORY: "not a repo" });
    expect(Either.isLeft(result) && result.left._tag).toBe("NotConfigured");
  });
});
