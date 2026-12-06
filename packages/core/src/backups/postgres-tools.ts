import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

/**
 * `pg_dump`, `pg_restore` and a scratch Postgres for the restore drill, from the official image of
 * the source's major version, run through Docker. A dump is only sure to load when `pg_dump` has the
 * server's major version, so the image is picked from the server's, never from what the host has.
 */

/** Same digests as CI and docker-compose.yml (a test keeps them in step). */
export const POSTGRES_IMAGES: Readonly<Record<number, string>> = {
  17: "postgres:17.11-alpine@sha256:e5d2edd28b1f8d40a0a6c0c9cdc545b19b56a0d5d88f94bc11a97d970d4700d0",
  18: "postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71",
};

/** A failure with a short code from the runner's own vocabulary (`pg_dump_failed`), safe to store. */
export class BackupStepError extends Error {
  override readonly name = "BackupStepError";
  constructor(
    readonly code: string,
    options?: { cause?: unknown },
  ) {
    super(code, options);
  }
}

export interface ScratchDatabase {
  /** Restores a custom-format dump in one transaction, stopping at the first error. */
  restore(dumpFile: string): Promise<void>;
  /** Runs one statement and returns its single value as text. */
  queryValue(statement: string): Promise<string>;
  stop(): Promise<void>;
}

export interface PostgresTools {
  dump(input: {
    sourceUrl: string;
    snapshot: string;
    /** Relative to the work directory. */
    file: string;
    schemas: readonly string[];
    excludeTableData: readonly string[];
  }): Promise<void>;
  startScratch(): Promise<ScratchDatabase>;
}

type RunOptions = { env?: Record<string, string>; capture?: boolean };

/** Runs a command; stderr passes through (CI masks secrets in it), stdout is returned when captured. */
function run(command: string, args: string[], code: string, options: RunOptions = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...options.env },
      stdio: ["ignore", options.capture ? "pipe" : "inherit", "inherit"],
    });
    let stdout = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.on("error", (cause) => reject(new BackupStepError(code, { cause })));
    child.on("close", (exit) => (exit === 0 ? resolve(stdout) : reject(new BackupStepError(code))));
  });
}

/**
 * A URL on this machine as a container sees it: `localhost` is the container itself, so it becomes
 * `host.docker.internal` (mapped to the host on Linux with `--add-host`).
 */
export function containerReachableUrl(url: string) {
  const parsed = new URL(url);
  if (["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
    parsed.hostname = "host.docker.internal";
  }
  return parsed.toString();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function dockerPostgresTools(input: {
  serverMajor: number;
  workDir: string;
  /** PEM of the CA that signs the source's certificate (Supabase): the dump then verifies it. */
  sslCa?: string;
}): PostgresTools {
  const image = POSTGRES_IMAGES[input.serverMajor];
  if (!image) throw new BackupStepError("unsupported_postgres_major");
  // Files in the work directory are the caller's (mode 0600), so tools run as the caller.
  const user = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;
  const mount = `${input.workDir}:/work`;

  return {
    async dump({ sourceUrl, snapshot, file, schemas, excludeTableData }) {
      const args = [
        "--format=custom",
        "--compress=zstd",
        `--snapshot=${snapshot}`,
        `--file=/work/${file}`,
        ...schemas.map((schema) => `--schema=${schema}`),
        ...excludeTableData.map((table) => `--exclude-table-data=${table}`),
      ];
      const url = new URL(containerReachableUrl(sourceUrl));
      if (input.sslCa) {
        const pem = input.sslCa.trim().replaceAll("\\n", "\n");
        await writeFile(`${input.workDir}/source-ca.pem`, pem, { mode: 0o600 });
        url.searchParams.set("sslmode", "verify-full");
        url.searchParams.set("sslrootcert", "/work/source-ca.pem");
      }
      // The URL goes in through the environment, never on a command line `ps` can show.
      await run(
        "docker",
        [
          "run",
          "--rm",
          "--user",
          user,
          "--add-host=host.docker.internal:host-gateway",
          "-v",
          mount,
          "-e",
          "BACKUP_SOURCE_URL",
          image,
          "sh",
          "-c",
          'exec pg_dump --dbname="$BACKUP_SOURCE_URL" "$@"',
          "pg_dump",
          ...args,
        ],
        "pg_dump_failed",
        { env: { BACKUP_SOURCE_URL: url.toString() } },
      );
    },

    async startScratch() {
      const name = `backup-drill-${randomBytes(6).toString("hex")}`;
      const password = randomBytes(18).toString("hex");
      await run(
        "docker",
        [
          "run",
          "-d",
          "--rm",
          "--name",
          name,
          "-e",
          "POSTGRES_PASSWORD",
          "-v",
          `${mount}:ro`,
          image,
        ],
        "scratch_start_failed",
        { env: { POSTGRES_PASSWORD: password }, capture: true },
      );
      const client = (args: string[], code: string, capture = false) =>
        run("docker", ["exec", "--user", user, "-e", "PGPASSWORD", name, ...args], code, {
          env: { PGPASSWORD: password },
          capture,
        });
      const stop = () =>
        run("docker", ["rm", "-f", name], "scratch_stop_failed", { capture: true }).then(() => {});
      try {
        // TCP, not the socket: while the image initialises, the server listens only on the socket.
        let ready = false;
        for (let i = 0; i < 60 && !ready; i++) {
          ready = await client(
            ["pg_isready", "-q", "-h", "127.0.0.1", "-U", "postgres"],
            "scratch_not_ready",
            true,
          )
            .then(() => true)
            .catch(() => false);
          if (!ready) await sleep(1000);
        }
        if (!ready) throw new BackupStepError("scratch_not_ready");
      } catch (error) {
        await stop().catch(() => {});
        throw error;
      }

      const connection = ["-h", "127.0.0.1", "-U", "postgres", "-d", "postgres"];
      return {
        async restore(dumpFile) {
          // Every database already has schema public: restoring its CREATE would fail the transaction.
          const list = await client(
            ["pg_restore", "-l", `/work/${dumpFile}`],
            "restore_failed",
            true,
          );
          const kept = list
            .split("\n")
            .filter((line) => !/^\d+; \d+ \d+ SCHEMA - public /.test(line))
            .join("\n");
          await writeFile(`${input.workDir}/${dumpFile}.list`, kept, { mode: 0o600 });
          await client(
            [
              "pg_restore",
              ...connection,
              "--single-transaction",
              "--exit-on-error",
              "--no-owner",
              "--no-privileges",
              `--use-list=/work/${dumpFile}.list`,
              `/work/${dumpFile}`,
            ],
            "restore_failed",
          );
        },
        async queryValue(statement) {
          const out = await client(
            [
              "psql",
              ...connection,
              "-X",
              "-q",
              "-A",
              "-t",
              "-v",
              "ON_ERROR_STOP=1",
              "-c",
              statement,
            ],
            "drill_query_failed",
            true,
          );
          return out.trim();
        },
        stop,
      };
    },
  };
}
