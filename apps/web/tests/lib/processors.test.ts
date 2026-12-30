import { describe, expect, it } from "vitest";
import { logStorageName, postHogRegion } from "@/lib/processors";

describe("postHogRegion", () => {
  it("says where PostHog's two clouds are, and nothing for any other host", () => {
    expect(postHogRegion("https://us.i.posthog.com")).toBe("the United States");
    expect(postHogRegion("https://eu.i.posthog.com")).toBe("the European Union");
    expect(postHogRegion("https://posthog.example")).toBeNull();
    expect(postHogRegion(undefined)).toBeNull();
  });
});

describe("logStorageName", () => {
  it("names Axiom only for its endpoints, and nothing when export is off", () => {
    expect(logStorageName(undefined)).toBeNull();
    expect(logStorageName(" ")).toBeNull();
    expect(logStorageName("https://api.axiom.co")).toBe("Axiom");
    expect(logStorageName("https://eu-central-1.aws.edge.axiom.co")).toBe("Axiom");
    expect(logStorageName("https://axiom.co.evil.example")).toBe("A log storage provider");
    expect(logStorageName("http://otel-collector:4318")).toBe("A log storage provider");
  });
});
