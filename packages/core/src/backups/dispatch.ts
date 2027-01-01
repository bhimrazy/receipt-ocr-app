import { Config, Context, Data, Effect, Layer, Redacted } from "effect";
import { NotConfigured } from "../errors";

/** The workflow file "Back up now" starts, on the branch its environment admits. */
export const BACKUP_WORKFLOW = { file: "db-backup.yml", ref: "main" } as const;

export const BACKUP_DISPATCH_ENV = ["BACKUP_GITHUB_TOKEN", "BACKUP_GITHUB_REPOSITORY"] as const;

/** GitHub refused or didn't answer. `kind` is `http-<status>`, `network` or `timeout`; safe to log. */
export class BackupDispatchError extends Data.TaggedError("BackupDispatchError")<{
  readonly kind: string;
  readonly cause?: unknown;
}> {}

const dispatchConfig = Config.all({
  // A fine-grained token with Actions: write on this repository only.
  token: Config.map(Config.nonEmptyString("BACKUP_GITHUB_TOKEN"), Redacted.make),
  repository: Config.nonEmptyString("BACKUP_GITHUB_REPOSITORY").pipe(
    Config.validate({
      message: "BACKUP_GITHUB_REPOSITORY must be owner/name",
      validation: (value) => /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(value),
    }),
  ),
});

export const backupDispatchConfigured: Effect.Effect<boolean> = dispatchConfig.pipe(
  Effect.as(true),
  Effect.orElseSucceed(() => false),
);

export class BackupDispatcher extends Context.Tag("@receipt-ocr/core/BackupDispatcher")<
  BackupDispatcher,
  {
    /** Starts the backup workflow for a requested run; `runnerUrl` when GitHub returns the run. */
    readonly dispatch: (
      backupRunId: string,
    ) => Effect.Effect<{ runnerUrl: string | null }, BackupDispatchError | NotConfigured>;
  }
>() {
  static readonly Live = Layer.succeed(BackupDispatcher, {
    dispatch: (backupRunId) =>
      Effect.gen(function* () {
        const { token, repository } = yield* dispatchConfig.pipe(
          Effect.mapError(
            (cause) => new NotConfigured({ message: "Back up now is not configured", cause }),
          ),
        );
        const response = yield* Effect.tryPromise({
          try: (signal) =>
            fetch(
              `https://api.github.com/repos/${repository}/actions/workflows/${BACKUP_WORKFLOW.file}/dispatches`,
              {
                method: "POST",
                signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
                headers: {
                  accept: "application/vnd.github+json",
                  authorization: `Bearer ${Redacted.value(token)}`,
                  "x-github-api-version": "2022-11-28",
                },
                body: JSON.stringify({
                  ref: BACKUP_WORKFLOW.ref,
                  inputs: { backup_run_id: backupRunId },
                  return_run_details: true,
                }),
              },
            ),
          catch: (cause) =>
            new BackupDispatchError({
              kind:
                cause instanceof DOMException && cause.name === "TimeoutError"
                  ? "timeout"
                  : "network",
              cause,
            }),
        });
        if (!response.ok) {
          return yield* new BackupDispatchError({ kind: `http-${response.status}` });
        }
        // 200 carries the run; an older API answers 204 with no body.
        if (response.status !== 200) return { runnerUrl: null };
        const body = yield* Effect.tryPromise(() => response.json() as Promise<unknown>).pipe(
          Effect.orElseSucceed(() => null),
        );
        const url = (body as { html_url?: unknown } | null)?.html_url;
        return {
          runnerUrl: typeof url === "string" && url.startsWith("https://github.com/") ? url : null,
        };
      }),
  });
}
