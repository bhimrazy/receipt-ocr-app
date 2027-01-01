import { execFileSync } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";

// Two uploads and the build must fit in the deploy's 10-minute token.
const TIMEOUT_MS = 60_000;

/** Only what the CLI needs: the build's environment also holds the production secrets. */
function cliEnv(): NodeJS.ProcessEnv {
  const { NODE_ENV, PATH, HOME, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
  return {
    ...{ NODE_ENV, PATH, HOME, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT },
    SENTRY_CLI_NO_TELEMETRY: "1",
  };
}

/**
 * Sends the build's source maps to Sentry, then deletes them, because the browser ones would be
 * public. A failed upload only leaves that release's stack traces minified. Runs from
 * next.config.ts once the code is compiled, before Next lists the files each function needs.
 */
export async function uploadSourceMaps({
  projectDir,
  distDir,
  release,
}: {
  projectDir: string;
  distDir: string;
  release: string | undefined;
}) {
  for (const dir of ["server", "static"].map((name) => path.resolve(projectDir, distDir, name))) {
    try {
      execFileSync(
        path.join(projectDir, "node_modules/.bin/sentry"),
        [
          ...["sourcemap", "upload", dir, "--ext", ".js", "--no-wait"],
          // server-reference-manifest.js holds the Server Actions encryption key.
          ...["--ignore", "*-manifest.*"],
          ...(release ? ["--release", release] : []),
        ],
        {
          stdio: "inherit",
          timeout: TIMEOUT_MS,
          env: cliEnv(),
        },
      );
    } catch (error) {
      process.stderr.write(
        `Warning: release ${release}'s source maps in ${path.basename(dir)} didn't reach Sentry: ${String(error)}\n`,
      );
    }
    for (const file of await readdir(dir, { recursive: true })) {
      if (file.endsWith(".map")) await rm(path.join(dir, file));
    }
  }
}
