# Benchmarks, scripts, Docker and CI

Everything that is not the app but keeps it honest: the OCR benchmark, the upload load test, repository checks,
container images and GitHub workflows. Deployment as a flow is on [its own page](flows/deployment.md).

## Contents

- [Monorepo tooling](#monorepo-tooling)
- [OCR benchmark](#ocr-benchmark)
- [Lighthouse](#lighthouse)
- [Load test](#load-test)
- [Scripts](#scripts)
- [Docker](#docker)
- [CI workflows](#ci-workflows)
- [Dependency rules](#dependency-rules)

## Monorepo tooling

| Tool       | Where                                                                                    | Notes                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun        | [`package.json`](../../package.json) `packageManager`                                    | Installs, runs scripts and tests; runs the production Docker image                                                                                 |
| Turborepo  | [`turbo.json`](../../turbo.json)                                                         | `build`, `dev`, `typecheck`, `test` across workspaces. Lists every env variable the build may read                                                 |
| Vitest     | [`vitest.config.mts`](../../vitest.config.mts)                                           | Three projects, `unit`, `int` and `int-alone`, over one alias table that points packages at their `src`; `server-only` is aliased to an empty stub |
| Playwright | [`apps/web/playwright.config.ts`](../../apps/web/playwright.config.ts)                   | Starts `next start` on 3004; desktop Chromium and a phone with a fixed fake camera; a random `x-forwarded-for` per worker                          |
| ESLint     | [`eslint.config.mjs`](../../eslint.config.mjs)                                           | `eslint-config-next`                                                                                                                               |
| bun fmt    | [`.prettierrc.json`](../../.prettierrc.json), [`.prettierignore`](../../.prettierignore) | Bun's built-in formatter, Prettier-compatible output; also formats Markdown                                                                        |
| knip       | [`knip.json`](../../knip.json)                                                           | Unused files and dependencies                                                                                                                      |

Packages have no build output: each `build` script is `bun check`, and Next.js compiles their TypeScript source
directly (`transpilePackages`).

## OCR benchmark

[`packages/bench/ocr.ts`](../../packages/bench/ocr.ts), run with `bun run bench:ocr`. It calls real models, billed to each chosen
provider's key (`GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`). `--dry-run` prints a cost estimate and calls
nothing.

```mermaid
flowchart LR
  fixtures[packages/bench/fixtures<br/>image + ground-truth JSON] --> run[packages/bench/ocr.ts]
  run -- "extractReceipt per model" --> ai[packages/ai]
  ai --> run
  run -- "scoreReceipt" --> score[packages/bench/score.ts]
  run -- "costOf, same price table as the app" --> ai
  run --> out[packages/bench/results/date.md]
```

- Fixtures are `<id>.png|jpg|pdf` plus `<id>.json`. The five today are synthetic, made by
  [`make-fixtures.mjs`](../../packages/bench/make-fixtures.mjs) (`bun run bench:fixtures`).
- [`score.ts`](../../packages/bench/score.ts) scores exact fields, amounts within 0.01, merchant by edit similarity, and line
  items by F1. It is unit-tested ([`score.test.ts`](../../packages/bench/tests/score.test.ts)).
- Accuracy is reported over all runs: a failed call counts as wrong on every field the key scores, and a per-field
  table gives n, a 95% Wilson interval, the figure over successful runs only, and made-up (a value where the key has
  none) and dropped (no value where the key has one) counts. A key of `null` is scored.
- `--set tune|holdout` picks a frozen split of the fixtures ([`split.ts`](../../packages/bench/split.ts): 3 of the 9
  real receipts are held out). Edit the prompt against tune; holdout is only reported, and its misses are never read
  while editing the prompt.
- Cost uses `costOf` from [`packages/ai/src/models.ts`](../../packages/ai/src/models.ts), so benchmark and app agree.
- Details and flags: [`packages/bench/README.md`](../../packages/bench/README.md).

**Planned:** a set of 20 to 30 real, PII-free receipts and more engines to compare
([parsers landscape](../archive/plans/2026-11-06-parsers-landscape.md)). No benchmark results are committed yet.

## Lighthouse

[`packages/bench/lighthouse.ts`](../../packages/bench/lighthouse.ts), run with `bun run bench:lighthouse`, scores a list
of pages on phone and desktop and prints the medians and the audits that cost points. Run by hand, not in CI. How to
read the numbers: [`packages/bench/README.md`](../../packages/bench/README.md).

## Load test

[`scripts/load.sh`](../../scripts/load.sh) runs the production image (`docker/Dockerfile.prod`) as a small server and
drives it with k6. [`docker-compose.load.yml`](../../docker-compose.load.yml) limits the app to 1 vCPU and 1 GB and
Postgres to 1 vCPU and 512 MB, turns on `pg_stat_statements`, and sets `OCR_PROVIDER=fixture` with
`FIXTURE_LATENCY_MS` so the model takes a realistic few seconds without costing anything. k6 comes from the official
`grafana/k6` image pinned by digest and runs on the compose network, so nothing is installed except Docker and Bun.

```mermaid
flowchart LR
  A[Build and start limited stack] --> B[Seed users, receipts, plan limits]
  B --> C[Warm up]
  C --> D[k6 scenarios]
  D --> E[Sample docker stats and Postgres]
  D --> F[report.mjs]
  E --> F
  F --> G[packages/bench/results/latest.md and load-date.json]
```

Scenarios are smoke, load, spike, soak and a capacity ladder; thresholds are k6 SLOs in
[`packages/bench/load/load.js`](../../packages/bench/load/load.js). The report joins k6 results with container CPU and memory, Postgres
connections, per-statement times and the app's wide events. Details: [`packages/bench/README.md`](../../packages/bench/README.md).

## Scripts

| Script                                                                               | Does                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`scripts/test.sh`](../../scripts/test.sh)                                           | Unit tests, then compose Postgres and RustFS, a throwaway database, migrations, integration tests, build and Playwright e2e. `--unit` stops after unit tests; `--keep-db` keeps the database |
| [`scripts/check-deps.ts`](../../scripts/check-deps.ts)                               | `bun run check:deps`: one version per package across the workspace, exact pins only, `bun.lock` in sync                                                                                      |
| [`scripts/refresh-throwaway-domains.ts`](../../scripts/refresh-throwaway-domains.ts) | `bun run throwaway:refresh <commit>`: replaces the list of [throwaway email domains](flows/auth.md#throwaway-addresses)                                                                      |
| [`scripts/screenshot.mjs`](../../scripts/screenshot.mjs)                             | Full-page screenshots of a running instance at desktop and phone widths, optionally signed in                                                                                                |

## Docker

```mermaid
flowchart TD
  base[oven/bun:1.5.0-alpine<br/>pinned by digest] --> builder
  builder[builder stage<br/>frozen install, next build standalone] --> runner
  builder -. "also runs" .-> migrate[migrate service<br/>bun run db:migrate]
  runner[runner stage<br/>bun apps/web/server.js, user nextjs]
```

| File                                                     | Used by                                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [`docker/Dockerfile.prod`](../../docker/Dockerfile.prod) | `bun run docker:app` and any self-hosted deploy. `NEXT_OUTPUT=standalone` only here                       |
| [`docker/Dockerfile.dev`](../../docker/Dockerfile.dev)   | `bun run docker:dev`: `next dev` with the repo bind-mounted                                               |
| [`docker-compose.yml`](../../docker-compose.yml)         | Postgres 18 on 5433, RustFS on 9000, a bucket-creating one-shot, a migrate one-shot, and the app profiles |

Images are pinned by digest. Containers have no restart policy, so they stay stopped until `bun run docker:up`, which
starts only Postgres, RustFS and the bucket one-shot: `migrate` is in the `app` and `dev` profiles. CI's `docker` job builds
`Dockerfile.prod`, migrates with its `builder` stage, starts it and checks readiness and files from `public/`.

## CI workflows

| Workflow                                                   | Trigger                                                  | Jobs                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`ci.yml`](../../.github/workflows/ci.yml)                 | Every PR, every push to `main`                           | `changes` (which files the PR touched), `static` (format, lint, deps, knip, audit), `checks` (typecheck, unit tests, build), `integration` (migrations and the integration suites, on Postgres 17 and 18), `e2e` (Postgres 17 and RustFS services, migrations, build, Playwright; four shards), `e2e-turnstile` (the Turnstile and analytics builds), `docker` (builds and starts the production image whenever code changed), and `ci-ok` |
| [`preview.yml`](../../.github/workflows/preview.yml)       | `preview` label added to a PR, or by hand                | Vercel preview deploy, linked on the PR (**View deployment**)                                                                                                                                                                                                                                                                                                                                                                              |
| [`production.yml`](../../.github/workflows/production.yml) | CI succeeded on a push to `main`, or by hand from `main` | `check` (does anything ship, are its migrations applied), then `deploy` once the owner approves: the commit CI tested, built on Vercel                                                                                                                                                                                                                                                                                                     |
| [`db-migrate.yml`](../../.github/workflows/db-migrate.yml) | By hand from `main` only                                 | `bun run db:migrate` against `staging-db` or `production-db` (GitHub environments holding `DIRECT_URL`) once CI passed on the commit, one run per database at a time                                                                                                                                                                                                                                                                       |
| [`load.yml`](../../.github/workflows/load.yml)             | By hand only (workflow_dispatch)                         | Builds the image, runs `scripts/load.sh` with the chosen scenarios and limits, uploads the report. No secrets                                                                                                                                                                                                                                                                                                                              |

### CI speed

- A new push to a PR cancels its running CI; runs on `main` are never cancelled, because production deploys the commit
  whose CI succeeded.
- `changes` lists the PR's files (merge commit against its base). Docs and Markdown only: just `static`. Also
  `packages/bench/` and unrelated workflows: `static` and `checks` but no e2e. Pushes to `main` run everything.
- `ci-ok` is the one job to require: it fails when any job failed or was cancelled. A skipped job passes, because
  `changes` said the PR doesn't need it.
- The shard total comes from the matrix, so changing the number of shards can't drop tests.
  [`shard-reporter.ts`](../../apps/web/e2e/shard-reporter.ts) picks each shard's tests through Playwright's reporter
  API, dealing them out one at a time (a serial file stays whole) by rough time, from a short list of slow specs in that
  file, because Playwright's own split leaves the slow camera tests together on the last machine. A unit test lists the
  real suite and checks that every test is in exactly one shard.
- A failed e2e test is tried once more. One that passes only then is marked flaky on the run's page, and the job stays green.
- [`next-cache`](../../.github/actions/next-cache/action.yml) keeps `apps/web/.next/cache` (Turbopack's build cache) per
  job, keyed by lockfile. Only `main` saves it, once per lockfile; PRs restore it. The repository's caches share 10 GB,
  and going over evicts the Chromium download too. [`playwright`](../../.github/actions/playwright/action.yml) caches the
  Chromium download by Playwright version; system libraries are installed every time.
- `integration` is a matrix over Postgres 17 (Supabase's major) and 18 (self-hosted Docker); `ci-ok` fails if
  either leg fails. Both run every suite. The e2e jobs run on 17 only.
- Running tests: `bun run test` is the `unit` project (everything except `*.int.test.ts`, no services). `bun run
test:int` is every `*.int.test.ts` found by glob (no file list to keep in sync), with `INTEGRATION=1`; it needs Postgres
  and RustFS (`scripts/test.sh` sets them up). Files run in parallel, four at a time in CI and two locally, and each
  worker gets [its own migrated database](../../packages/db/tests/int-databases.ts), dropped at the end. A file that
  changes the whole Postgres server goes in the `int-alone` project, which runs after the rest. Browser tests are
  `bun run test:e2e`. `scripts/test.sh` runs all three, as CI does.
- Integration tests that only need an account call `cheapPasswords()`
  ([`cheap-passwords.ts`](../../apps/web/tests/cheap-passwords.ts)) before the first sign-up. `password-upgrade.int.test.ts`
  and `password.test.ts` keep the real hashing cost.
- Unit tests: one Vitest run takes 60 to 95 s on a runner, about two thirds of it imports, so pool settings are left at
  the defaults.
- E2E tests make their accounts through the API (`signUp` in [`helpers.ts`](../../apps/web/e2e/helpers.ts)); specs about
  signing up use the form (`signUpWithForm`). Specs never share an account. After `signUp`, open the first page with
  `openPage`, which waits until React has hydrated it.
- E2E auth forms set `data-ready` once hydrated and the helpers wait for it. Typing before hydration is lost and an early
  submit reloads the page, which showed up as sign-up staying on `/sign-up`.

### Vercel previews

The free plan allows 100 deployments a day, production included, and 10 GB of function storage. A PR gets a preview
only when the `preview` label is added, once per label; later pushes don't redeploy. Never for Dependabot or fork PRs.

All third-party actions are pinned to a commit SHA. [`.github/actions/setup-bun`](../../.github/actions/setup-bun/action.yml)
installs the pinned Bun and runs `bun install --frozen-lockfile`. The Vercel CLI has
its own pinned lockfile in [`tools/deploy-cli`](../../tools/deploy-cli), outside `.github/` because Dependabot opens
PRs there only for GitHub Actions.

## Dependency rules

- Exact versions only, one version per package, checked by `check:deps`.
- Releases must be at least 7 days old: `minimumReleaseAge = 604800` (seconds) in [`bunfig.toml`](../../bunfig.toml).
- Installs use `--frozen-lockfile` in CI and Docker.
- Dependabot groups minors and patches in one weekly PR and opens each major on its own; majors that need a planned
  migration are ignored in [`dependabot.yml`](../../.github/dependabot.yml), with the reason beside each.
- `bun audit --audit-level=high` fails CI on high or critical advisories.
