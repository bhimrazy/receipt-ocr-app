import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The feedback rule (roles, durations) lives in notify's toastOptions; a direct add would skip it.
// This sits in apps/web so a change here, not only in packages/ui, runs it.
const webRoot = path.resolve(import.meta.dirname, "../..");
const files = ["app", "components", "lib"].flatMap((dir) =>
  readdirSync(path.join(webRoot, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name)),
);

describe("app code", () => {
  it("shows toasts through notify, never the toast manager directly", () => {
    const offenders = files.filter((file) =>
      /\btoast\.(?:add|update|promise)\(|\buseToastManager\b|\bcreateToastManager\b/.test(
        readFileSync(file, "utf8"),
      ),
    );
    expect(offenders.map((file) => path.relative(webRoot, file))).toEqual([]);
  });
});
