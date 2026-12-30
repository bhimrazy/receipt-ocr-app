import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "@/lib/csp";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((part) => part.startsWith(`${name} `));

describe("buildContentSecurityPolicy", () => {
  it("allows Cloudflare challenges in script and frame sources when Turnstile is on", () => {
    const csp = buildContentSecurityPolicy("0x4AAA");
    expect(directive(csp, "script-src")).toContain("https://challenges.cloudflare.com");
    expect(directive(csp, "frame-src")).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("report-uri /api/csp-report");
  });

  it("leaves Cloudflare out when the site key is unset or blank", () => {
    for (const key of [undefined, "", "  "]) {
      expect(buildContentSecurityPolicy(key)).not.toContain("cloudflare.com");
    }
  });

  it("lets WebAssembly compile for on-device OCR without allowing JS eval", () => {
    const scriptSrc = directive(buildContentSecurityPolicy(undefined), "script-src")!;
    expect(scriptSrc.split(" ")).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc.split(" ")).not.toContain("'unsafe-eval'");
  });

  it("lets the app register its own service worker and manifest, nothing else", () => {
    const csp = buildContentSecurityPolicy(undefined);
    expect(directive(csp, "worker-src")).toBe("worker-src 'self'");
    expect(directive(csp, "manifest-src")).toBe("manifest-src 'self'");
  });

  it("adds Google Analytics origins only when GA is on", () => {
    const off = buildContentSecurityPolicy(undefined);
    expect(off).not.toMatch(/google/);
    expect(directive(off, "connect-src")).toBe("connect-src 'self'");

    const on = buildContentSecurityPolicy(undefined, { googleAnalytics: true });
    expect(directive(on, "script-src")).toContain("https://www.googletagmanager.com");
    expect(directive(on, "connect-src")).toContain("https://*.google-analytics.com");
    expect(directive(on, "connect-src")).toContain("https://*.analytics.google.com");
    // GA4 without ads features: no doubleclick or ad-serving origins.
    expect(on).not.toMatch(/doubleclick|googlesyndication|googleadservices/);
  });

  it("adds Paddle's script, checkout frame and API origins only when billing is configured", () => {
    const off = buildContentSecurityPolicy(undefined);
    expect(off).not.toMatch(/paddle/);

    const on = buildContentSecurityPolicy(undefined, { paddle: true });
    expect(directive(on, "script-src")).toContain("https://cdn.paddle.com");
    expect(directive(on, "frame-src")).toContain("https://buy.paddle.com");
    expect(directive(on, "frame-src")).toContain("https://sandbox-buy.paddle.com");
    expect(directive(on, "connect-src")).toContain("https://*.paddle.com");
    // The app itself still can't be framed by Paddle or anyone else.
    expect(directive(on, "frame-ancestors")).toBe("frame-ancestors 'none'");
  });

  it("allows Sentry's ingest origin only when browser error reporting is built in", () => {
    expect(directive(buildContentSecurityPolicy(undefined), "connect-src")).not.toMatch(/sentry/);
    const on = buildContentSecurityPolicy(undefined, {
      sentryIngest: "https://o1.ingest.us.sentry.io",
    });
    expect(directive(on, "connect-src")).toBe("connect-src 'self' https://o1.ingest.us.sentry.io");
    expect(directive(on, "script-src")).not.toMatch(/sentry/);
  });

  it("allows PostHog's host for requests only, and only when it is configured", () => {
    expect(buildContentSecurityPolicy(undefined)).not.toMatch(/posthog/);
    const on = buildContentSecurityPolicy(undefined, { postHogHost: "https://eu.i.posthog.com" });
    expect(directive(on, "connect-src")).toBe("connect-src 'self' https://eu.i.posthog.com");
    expect(directive(on, "script-src")).not.toMatch(/posthog/);
  });
});
