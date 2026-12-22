import { describe, expect, it } from "vitest";
import { requestLocation } from "@/lib/telemetry/geo";

const onVercel = { VERCEL: "1" };
const headers = (h: Record<string, string>) => new Headers(h);

describe("requestLocation", () => {
  it("reads country, region and a percent-encoded city on Vercel", () => {
    const h = headers({
      "x-vercel-ip-country": "NP",
      "x-vercel-ip-country-region": "BA",
      "x-vercel-ip-city": "Kathmandu",
    });
    expect(requestLocation(h, onVercel)).toEqual({
      country: "NP",
      region: "BA",
      city: "Kathmandu",
    });
    const encoded = headers({ "x-vercel-ip-country": "DE", "x-vercel-ip-city": "M%C3%BCnchen" });
    expect(requestLocation(encoded, onVercel)).toEqual({ country: "DE", city: "München" });
  });

  it("trusts the headers only on Vercel, where a client cannot set them", () => {
    const h = headers({ "x-vercel-ip-country": "US", "x-vercel-ip-city": "Austin" });
    expect(requestLocation(h, {})).toBeNull();
  });

  it("drops a missing or malformed country, and with it the rest", () => {
    expect(requestLocation(headers({}), onVercel)).toBeNull();
    expect(requestLocation(headers({ "x-vercel-ip-country": "usa" }), onVercel)).toBeNull();
  });

  it("drops a region or city that does not look like one", () => {
    const h = headers({
      "x-vercel-ip-country": "US",
      "x-vercel-ip-country-region": "<script>",
      "x-vercel-ip-city": "%E0%A4%A",
    });
    expect(requestLocation(h, onVercel)).toEqual({ country: "US" });
    const long = headers({ "x-vercel-ip-country": "US", "x-vercel-ip-city": "a".repeat(200) });
    expect(requestLocation(long, onVercel)).toEqual({ country: "US" });
    const email = headers({ "x-vercel-ip-country": "US", "x-vercel-ip-city": "me@example.com" });
    expect(requestLocation(email, onVercel)).toEqual({ country: "US" });
  });
});
