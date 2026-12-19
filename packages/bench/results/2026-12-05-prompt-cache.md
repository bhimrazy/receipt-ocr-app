# Prompt cache on the system prompt, Claude Haiku 5.5 (2026-12-05)

Private set of 62 photos (21 receipts), prompt v3, effort low, `--prep app`, 1 call each, concurrency 3, uncached arm first.
`bun ocr.ts ... --no-cache` is the uncached arm.

| | uncached | cached |
|---|---|---|
| cost per call | $0.00134 | $0.00095 (-29%) |
| cost per 1,000 | $1.34 | $0.95 |
| cache reads | 0 | 59 of 59 warm calls, 4,772 tokens each |
| cache writes | 0 | 3 calls x 4,772 tokens (the first three, which ran in parallel) |
| p50 latency | 5.9 s | 6.1 s |
| key-four, per photo | 89% | 84% |

- The cached prefix is 4,772 tokens, the whole prompt and schema. The breakpoint on the system message covers the
  schema too, so no second breakpoint is needed. The image and the date line come after it.
- Break-even hit rate: a miss costs 1.25x on the prefix and a hit 0.1x, so caching wins above
  1.25 - 1.15h = 1, h = 22%.
- The 5-minute TTL (refreshed by each hit) means a workspace sending less than one receipt per 5 minutes pays
  the write each time (1.25x on the prefix) and gains nothing. The burst run here is the best case.
- Accuracy: no receipt is worse by more than 1/6. Four single photos lost one key field in the cached arm. A second
  uncached run flipped three of the same four fields against the first uncached run, so this is sampling noise, not the cache.
