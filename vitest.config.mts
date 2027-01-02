import path from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

const intTest = {
  exclude: ["**/node_modules/**", "**/.next/**", "**/dist/**"],
  env: { INTEGRATION: "1" },
  testTimeout: 30_000,
  hookTimeout: 30_000,
};
// Creates and drops the roles Supabase has, which the other migration suites' SQL looks for.
const intAlone = ["apps/web/tests/lib/migration-data-api-grants.int.test.ts"];

/**
 * Three projects over one alias table. `unit` is pure logic (no database, no network, no browser DOM; components render
 * to static markup). `int` is every `*.int.test.ts`, found by glob, against the compose Postgres and RustFS
 * (`scripts/test.sh`, CI `integration` job); files run in parallel, each worker on its own database.
 * `int-alone` runs after it: files that change the whole Postgres server, which a database of one's own doesn't isolate.
 */
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["apps/**/*.test.{ts,tsx}", "packages/**/*.test.ts"],
          exclude: ["**/node_modules/**", "**/.next/**", "**/dist/**", "**/*.int.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "int",
          ...intTest,
          include: ["apps/**/*.int.test.ts", "packages/**/*.int.test.ts"],
          exclude: [...intTest.exclude, ...intAlone],
          maxWorkers: process.env.CI ? 4 : 2,
          globalSetup: "packages/db/tests/int-databases.ts",
          setupFiles: "packages/db/tests/int-worker.ts",
        },
      },
      {
        extends: true,
        test: {
          name: "int-alone",
          ...intTest,
          include: intAlone,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
  resolve: {
    // Mirrors each package's `exports`: a new subpath export needs a line here too.
    alias: {
      "server-only": path.join(root, "vitest.server-only.ts"),
      "@/": `${path.join(root, "apps/web")}/`,
      "@receipt-ocr/ai/categories": path.join(root, "packages/ai/src/categories.ts"),
      "@receipt-ocr/ai/models": path.join(root, "packages/ai/src/models.ts"),
      "@receipt-ocr/ai/image-size": path.join(root, "packages/ai/src/image-size.ts"),
      "@receipt-ocr/ai": path.join(root, "packages/ai/src/index.ts"),
      "@receipt-ocr/core/telemetry/otlp": path.join(root, "packages/core/src/telemetry/otlp.ts"),
      "@receipt-ocr/core/telemetry": path.join(root, "packages/core/src/telemetry/index.ts"),
      "@receipt-ocr/core/bulk-limits": path.join(root, "packages/core/src/bulk-limits.ts"),
      "@receipt-ocr/core/workspace-name": path.join(root, "packages/core/src/workspace-name.ts"),
      "@receipt-ocr/core/group-rules": path.join(root, "packages/core/src/group-rules.ts"),
      "@receipt-ocr/core/interest": path.join(root, "packages/core/src/interest.ts"),
      "@receipt-ocr/core/plans": path.join(root, "packages/core/src/plans.ts"),
      "@receipt-ocr/core/upload-limits": path.join(root, "packages/core/src/upload-limits.ts"),
      "@receipt-ocr/core/review-reasons": path.join(root, "packages/core/src/review-reasons.ts"),
      "@receipt-ocr/core/receipt-fields": path.join(root, "packages/core/src/receipt-fields.ts"),
      "@receipt-ocr/core/extraction-fields": path.join(
        root,
        "packages/core/src/extraction-fields.ts",
      ),
      "@receipt-ocr/core": path.join(root, "packages/core/src/index.ts"),
      "@receipt-ocr/calendar": path.join(root, "packages/calendar/src/index.ts"),
      "@receipt-ocr/db": path.join(root, "packages/db/src/index.ts"),
      "@receipt-ocr/email": path.join(root, "packages/email/src/index.ts"),
      "@receipt-ocr/ocr-local/node": path.join(root, "packages/ocr-local/bench/node.ts"),
      "@receipt-ocr/ocr-local/runtime": path.join(root, "packages/ocr-local/src/runtime.ts"),
      "@receipt-ocr/ocr-local": path.join(root, "packages/ocr-local/src/index.ts"),
      "@receipt-ocr/storage": path.join(root, "packages/storage/src/index.ts"),
      "@receipt-ocr/vision": path.join(root, "packages/vision/src/index.ts"),
    },
  },
});
