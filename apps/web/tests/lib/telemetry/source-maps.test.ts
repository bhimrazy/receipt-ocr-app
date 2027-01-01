import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uploadSourceMaps } from "@/lib/telemetry/source-maps";

let projectDir: string;

beforeEach(async () => {
  projectDir = await mkdtemp(path.join(tmpdir(), "source-maps-"));
  for (const dir of ["server/app", "static/chunks"]) {
    await mkdir(path.join(projectDir, ".next", dir), { recursive: true });
    await writeFile(path.join(projectDir, ".next", dir, "a.js"), "");
    await writeFile(path.join(projectDir, ".next", dir, "a.js.map"), "{}");
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(projectDir, { recursive: true });
});

const upload = () => uploadSourceMaps({ projectDir, distDir: ".next", release: "abc1234" });

/** A stand-in for the Sentry CLI that writes down what it was given. */
async function fakeCli() {
  const bin = path.join(projectDir, "node_modules/.bin");
  const log = path.join(projectDir, "calls.txt");
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "sentry"), `#!/bin/sh\necho "$@" >> "${log}"\nenv >> "${log}"\n`);
  await chmod(path.join(bin, "sentry"), 0o755);
  return () => readFile(log, "utf8");
}

// The folder has no Sentry CLI here, so every upload fails.
it("deletes every source map, and keeps the build going, when the upload fails", async () => {
  await upload();
  const files = await readdir(path.join(projectDir, ".next"), { recursive: true });
  expect(files.filter((file) => /\.(js|map)$/.test(file)).sort()).toEqual([
    "server/app/a.js",
    "static/chunks/a.js",
  ]);
});

it("never sends manifests, which hold the Server Actions key", async () => {
  const calls = await fakeCli();
  await upload();
  expect((await calls()).match(/--ignore \*-manifest\.\*/g)).toHaveLength(2);
});

it("doesn't hand the CLI the production secrets", async () => {
  const calls = await fakeCli();
  vi.stubEnv("SENTRY_AUTH_TOKEN", "sentry-token");
  vi.stubEnv("DATABASE_URL", "database-secret");
  await upload();
  expect(await calls()).toContain("sentry-token");
  expect(await calls()).not.toContain("database-secret");
});
