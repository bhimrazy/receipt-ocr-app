#!/usr/bin/env bash
# Temporary: runs production.yml's upload step on a real build against a local stand-in for Sentry.
set -euo pipefail
root=$PWD; here=$root/.github/scripts/proof
mkdir -p .vercel/output/static .vercel/output/functions/index.func
cp -r apps/web/.next/static .vercel/output/static/_next-static; mkdir -p .vercel/output/static/_next; mv .vercel/output/static/_next-static .vercel/output/static/_next/static
find apps/web/.next/server -name '*.js' | jq -R . | jq -s '{filePathMap: (map({(.): .}) | add)}' > .vercel/output/functions/index.func/.vc-config.json
# What the old step selected.
old=$RUNNER_TEMP/old.txt; : > "$old"
while IFS= read -r -d '' js; do
  url=$(tail -c 4096 "$js" | sed -n 's|^//# sourceMappingURL=\([^ ]*\)$|\1|p' | tail -n 1)
  map="$(dirname "$js")/$(printf '%b' "${url//%/\\x}")"
  if [ -z "$url" ] || [ ! -f "$map" ]; then map="$js.map"; fi
  if [ -f "$map" ]; then printf '%s\t%s\n' "$js" "$map" >> "$old"; fi
done < <(find apps/web/.next/server .vercel/output/static/_next -name '*.js' -not -path '*/node_modules/*' -print0)
echo "old selection: $(wc -l < "$old") bundles, $(awk -F'\t' '$2!=$1".map"' "$old" | wc -l) with a map of another name"
mkdir -p "$RUNNER_TEMP/before"; cut -f1 "$old" | tar cf - -T - | tar xf - -C "$RUNNER_TEMP/before"; cut -f2 "$old" | sort -u | tar cf - -T - | tar xf - -C "$RUNNER_TEMP/before"
mkdir -p "$RUNNER_TEMP/deploy-cli"; cp tools/deploy-cli/{package.json,bun.lock,bunfig.toml} "$RUNNER_TEMP/deploy-cli/"
BUN_INSTALL_CACHE_DIR=$(mktemp -d) bun install --frozen-lockfile --cwd "$RUNNER_TEMP/deploy-cli"
node "$here/fake-sentry.cjs" "$RUNNER_TEMP/sent" 4599 & trap 'kill %1 || true' EXIT; sleep 1
python3 "$here/step.py" .github/workflows/production.yml > "$RUNNER_TEMP/step.sh"
token="sntrys_$(printf '{"iat":1,"url":"http://127.0.0.1:4599","region_url":"http://127.0.0.1:4599","org":"example-org"}' | base64 -w0 | tr -d '=')_testsecret"
time env SENTRY_AUTH_TOKEN="$token" SENTRY_ORG=example-org SENTRY_PROJECT=example COMMIT_SHA="$GITHUB_SHA" SENTRY_CLI_NO_TELEMETRY=1 bash -e "$RUNNER_TEMP/step.sh"
cat "$RUNNER_TEMP/sent/requests.log"
node "$here/check.cjs" "$old" "$RUNNER_TEMP/before" "$RUNNER_TEMP/sent" || echo "CHECK FAILED"
# The next step of the workflow, then the app on the changed files.
find .vercel/output apps/web/.next -name '*.map' -delete; [ -z "$(find .vercel/output apps/web/.next -name '*.map' -print -quit)" ] && echo "no map left"
cp -r .vercel/output/static/_next/static/. apps/web/.next/static/
(cd apps/web && PORT=3999 bun run start > "$RUNNER_TEMP/next.log" 2>&1 &) ; sleep 8
for p in / /pricing /sign-in /receipt-to-csv /api/health; do echo "$p $(curl -s -o "$RUNNER_TEMP/page" -w '%{http_code}' "localhost:3999$p")"; done
curl -s localhost:3999/ > "$RUNNER_TEMP/page"
js=$(grep -oE '/_next/static/chunks/[^"]+\.js' "$RUNNER_TEMP/page" | sort -u); n=0; ok=0
for f in $js; do n=$((n+1)); if curl -s "localhost:3999$f" | grep -q 'debugId='; then ok=$((ok+1)); fi; done; echo "home page scripts: $n, with a debug ID: $ok; a map served: $(curl -s -o /dev/null -w '%{http_code}' "localhost:3999$(echo "$js" | head -1).map")"
tail -5 "$RUNNER_TEMP/next.log"
