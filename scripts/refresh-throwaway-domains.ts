#!/usr/bin/env bun
// Replaces the throwaway-domain list with the one at a commit you have looked at:
//   bun run throwaway:refresh <40-character commit> [--accept-removals]
// The file is untrusted input: only its bytes are read, and one odd line stops the refresh.
import path from "node:path";

const REPO = "disposable-email-domains/disposable-email-domains";
const FILE = "disposable_email_blocklist.conf";
const OUT = path.join(import.meta.dirname, "../apps/web/lib/throwaway-domains.json");
const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** A refresh that drops more of the list than this needs `--accept-removals`. */
const MAX_REMOVED = 0.1;

const args = process.argv.slice(2);
const acceptRemovals = args.includes("--accept-removals");
const [commit = "", ...rest] = args.filter((arg) => arg !== "--accept-removals");
if (!/^[0-9a-f]{40}$/.test(commit) || rest.length > 0) {
  console.error("Usage: bun run throwaway:refresh <40-character commit> [--accept-removals]");
  process.exit(2);
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

// GitHub also serves commits that exist only in someone's fork under this repository's URLs.
const compared = (await (
  await get(`https://api.github.com/repos/${REPO}/compare/main...${commit}`)
).json()) as { status: string; merge_base_commit: { commit: { committer: { date: string } } } };
if (compared.status !== "behind" && compared.status !== "identical") {
  throw new Error(`${commit} is not on main (${compared.status})`);
}

const raw = `https://raw.githubusercontent.com/${REPO}/${commit}`;
const license = await (await get(`${raw}/LICENSE.txt`)).text();
if (!license.startsWith("CC0 1.0 Universal")) throw new Error("The licence is no longer CC0 1.0");

const text = await (await get(`${raw}/${FILE}`)).text();
const domains = text.replace(/\n$/, "").split("\n");
const odd = domains.findIndex((line) => !DOMAIN.test(line));
if (odd !== -1) throw new Error(`Line ${odd + 1} is not a plain domain name`);
if (new Set(domains).size !== domains.length) throw new Error("A domain is listed twice");

const before = new Set<string>(
  ((await Bun.file(OUT).exists()) ? await Bun.file(OUT).json() : { domains: [] }).domains,
);
const now = new Set(domains);
const added = domains.filter((domain) => !before.has(domain)).length;
const removed = [...before].filter((domain) => !now.has(domain)).length;
if (removed > before.size * MAX_REMOVED && !acceptRemovals) {
  throw new Error(
    `${removed} of ${before.size} domains would go. If that is right, add --accept-removals`,
  );
}
await Bun.write(
  OUT,
  `${JSON.stringify(
    {
      source: `https://github.com/${REPO}/blob/${commit}/${FILE}`,
      license: "CC0-1.0",
      commit,
      committed: compared.merge_base_commit.commit.committer.date.slice(0, 10),
      // With a final newline whether or not upstream has one, as the unit test hashes it.
      sha256: new Bun.CryptoHasher("sha256").update(`${domains.join("\n")}\n`).digest("hex"),
      domains,
    },
    null,
    2,
  )}\n`,
);
console.log(`${domains.length} domains: ${added} added, ${removed} removed.`);
