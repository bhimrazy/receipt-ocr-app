import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { CONSENT_COOKIE } from "./lib/consent/config";
import { REJECT_ALL, makeRecord, serializeConsent } from "./lib/consent/state";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3004";

// The app rate-limits sign-up per client IP from a trusted header (TRUSTED_IP_HEADERS). Each
// worker process loads this config, so each gets its own address and its own bucket.
const clientIp = `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${process.pid % 255}`;

const nowSeconds = Math.floor(Date.now() / 1000);
// An hour old: the install sheet waits 10 seconds after a choice, which a worker's first test would hit.
const answeredAt = nowSeconds - 3600;

// Black-box suite against a built app: `next build` first, then this starts `next start`
// (or reuses a server already on the port).
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Temporary: only the date-skipped upgrade tests and the header counts.
  grep: /TEMP|below 80% nothing|closing the modal keeps|monthly limit with checkout closed|from 80% Home says|under 80% neither shows/,
  reporter: [
    ["list"],
    // `github` also notes each test that passed only on its retry, on the run's page.
    ...(process.env.CI ? ([["github"], ["html", { open: "never" }]] as const) : []),
    // Picks the tests of `--shard`, so it must stay in every configuration that shards.
    ["./e2e/shard-reporter.ts"],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    colorScheme: "dark",
    extraHTTPHeaders: { "x-forwarded-for": clientIp },
    // A visitor who has already answered, so the consent card isn't on every page. The consent
    // specs start without it.
    storageState: {
      cookies: [
        {
          name: CONSENT_COOKIE,
          value: encodeURIComponent(serializeConsent(makeRecord(REJECT_ALL, answeredAt))),
          domain: new URL(baseURL).hostname,
          path: "/",
          expires: nowSeconds + 86_400,
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /capture\.spec\.ts/,
    },
    {
      // Touch, phone-sized Chromium (pointer: coarse) with its built-in fake camera, which grants access without a prompt.
      name: "mobile-camera",
      testMatch: /capture\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        permissions: ["camera"],
        launchOptions: {
          args: [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            // One still of a synthetic, well-lit receipt. About a third of the frames of Chromium's own
            // moving pattern count as dark, and then the photo check's warning shows.
            `--use-file-for-fake-video-capture=${path.join(import.meta.dirname, "e2e/fixtures/lit-receipt.mjpeg")}`,
          ],
        },
      },
    },
  ],
  webServer: {
    command: "bun run start",
    env: { NODE_OPTIONS: `--require ${path.join(import.meta.dirname, "e2e/tomorrow.cjs")}` },
    url: `${baseURL}/sign-in`,
    reuseExistingServer: !process.env.CI || Boolean(process.env.E2E_REUSE_SERVER),
    timeout: 120_000,
  },
});
