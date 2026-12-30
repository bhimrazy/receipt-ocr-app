import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, writeFile } from "node:fs/promises";

/**
 * `pg_dump`, `pg_restore` and a scratch Postgres for the restore check, from the official image of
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

const MINUTE_MS = 60_000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "host.docker.internal"]);

/** An error line without what it quotes or addresses: a host, a user, a value, but names too. */
function redact(line: string) {
  return (
    line
      // `invalid input syntax for type uuid: "…"`: the value may hold quotes itself, so cut to the end.
      .replace(/: ".*$/, ': "…"')
      .replace(/"[^"]*"?/g, '"…"')
      // The pooler names its user, which holds the project ref, without quotes.
      .replace(/(tenant\/user\s+)\S+/gi, "$1…")
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:[\da-f]{0,4}:){2,}[\da-f]{0,4}\b/gi, "…")
      .replace(/\b(?:[a-z\d-]+\.)+[a-z]{2,}\b/gi, "…")
  );
}

/**
 * The lines of a tool's stderr that are safe in a public CI log: the error lines themselves, redacted
 * and cut short, without the DETAIL, CONTEXT, HINT, LINE or "Command was" lines, which can quote row
 * values.
 */
export function publicErrorLines(stderr: string): string[] {
  return stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /\b(error|fatal)\b/i.test(line))
    .filter((line) => !/^(DETAIL|CONTEXT|HINT|LINE \d+|QUERY|Command was)\b/i.test(line))
    .map(redact)
    .map((line) => (line.length > 200 ? `${line.slice(0, 200)}…` : line))
    .slice(0, 5);
}

type RunOptions = {
  env?: Record<string, string>;
  capture?: boolean;
  timeoutMs?: number;
  /** A container to remove if the command times out: killing `docker run` leaves it running. */
  container?: string;
  /** Full stderr goes here (removed with the work directory); only `publicErrorLines` is printed. */
  errorLog?: string;
};

function run(command: string, args: string[], code: string, options: RunOptions = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...options.env },
      stdio: ["ignore", options.capture ? "pipe" : "ignore", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const timer = setTimeout(
      () => {
        timedOut = true;
        child.kill("SIGKILL");
        if (options.container)
          spawn("docker", ["rm", "-f", options.container], { stdio: "ignore" });
      },
      options.timeoutMs ?? 2 * MINUTE_MS,
    );
    child.on("error", (cause) => {
      clearTimeout(timer);
      reject(new BackupStepError(code, { cause }));
    });
    child.on("close", async (exit) => {
      clearTimeout(timer);
      if (exit === 0 && !timedOut) return resolve(stdout);
      if (stderr && options.errorLog) await appendFile(options.errorLog, stderr).catch(() => {});
      for (const line of publicErrorLines(stderr)) process.stderr.write(`backup: ${line}\n`);
      reject(new BackupStepError(timedOut ? code.replace(/_failed$/, "_timeout") : code));
    });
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

/**
 * The URL `pg_dump` connects with. A remote host is always verified (`verify-full`): against the
 * given CA, or the system's. A local one (tests, compose) is left as it is.
 */
export function dumpUrl(sourceUrl: string, sslCaPath: string | null) {
  const url = new URL(containerReachableUrl(sourceUrl));
  if (LOCAL_HOSTS.has(url.hostname)) return url.toString();
  url.searchParams.set("sslmode", "verify-full");
  url.searchParams.set("sslrootcert", sslCaPath ?? "system");
  return url.toString();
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
  const errorLog = `${input.workDir}/tool-errors.log`;

  return {
    async dump({ sourceUrl, snapshot, file, schemas, excludeTableData }) {
      const args = [
        "--format=custom",
        "--compress=zstd",
        `--snapshot=${snapshot}`,
        // Fail rather than wait behind a migration's lock for the whole job.
        "--lock-wait-timeout=60s",
        `--file=/work/${file}`,
        ...schemas.map((schema) => `--schema=${schema}`),
        ...excludeTableData.map((table) => `--exclude-table-data=${table}`),
      ];
      let caPath: string | null = null;
      if (input.sslCa) {
        const pem = input.sslCa.trim().replaceAll("\\n", "\n");
        await writeFile(`${input.workDir}/source-ca.pem`, pem, { mode: 0o600 });
        caPath = "/work/source-ca.pem";
      }
      const name = `backup-dump-${randomBytes(6).toString("hex")}`;
      // The URL goes in through the environment, never on a command line `ps` can show.
      await run(
        "docker",
        [
          "run",
          "--rm",
          "--name",
          name,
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
        {
          env: { BACKUP_SOURCE_URL: dumpUrl(sourceUrl, caPath) },
          timeoutMs: 20 * MINUTE_MS,
          container: name,
          errorLog,
        },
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
        { env: { POSTGRES_PASSWORD: password }, capture: true, timeoutMs: 5 * MINUTE_MS, errorLog },
      );
      const client = (args: string[], code: string, capture = false, timeoutMs?: number) =>
        run("docker", ["exec", "--user", user, "-e", "PGPASSWORD", name, ...args], code, {
          env: { PGPASSWORD: password },
          capture,
          timeoutMs,
          errorLog,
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
            false,
            15 * MINUTE_MS,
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
            10 * MINUTE_MS,
          );
          return out.trim();
        },
        stop,
      };
    },
  };
}
