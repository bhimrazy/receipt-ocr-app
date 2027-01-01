import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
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

afterEach(() => rm(projectDir, { recursive: true }));

// This folder has no Sentry CLI, so every upload fails.
it("deletes every source map, and keeps the build going, when the upload fails", async () => {
  await uploadSourceMaps({ projectDir, distDir: ".next", release: "abc1234" });
  const files = await readdir(path.join(projectDir, ".next"), { recursive: true });
  expect(files.filter((file) => /\.(js|map)$/.test(file)).sort()).toEqual([
    "server/app/a.js",
    "static/chunks/a.js",
  ]);
});
