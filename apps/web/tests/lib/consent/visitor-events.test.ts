import type { CaptureResult } from "posthog-js";
import { describe, expect, it } from "vitest";
import { filterVisitorEvent } from "@/lib/consent/visitor-events";

const origin = "https://receipts.example";
const at = (pathname: string) => ({ origin, pathname });

function event(name: string, properties: Record<string, unknown> = {}): CaptureResult {
  return {
    uuid: "0190",
    event: name,
    properties: {
      token: "phc_test",
      distinct_id: "anon",
      $current_url: `${origin}/pricing`,
      $pathname: "/pricing",
      ...properties,
    },
    $set: { email: "ada@example.com" },
    $set_once: { $initial_current_url: `${origin}/app/receipts/r1` },
  };
}

describe("which events are sent", () => {
  it("sends page views, leaves, clicks and web vitals from public pages, and nothing else", () => {
    for (const name of ["$pageview", "$pageleave", "$autocapture", "$rageclick", "$web_vitals"]) {
      expect(filterVisitorEvent(event(name), at("/pricing"))?.event).toBe(name);
    }
    for (const name of ["$set", "$identify", "$snapshot", "$copy_autocapture", "$exception"]) {
      expect(filterVisitorEvent(event(name), at("/pricing")), name).toBeNull();
    }
    expect(filterVisitorEvent(null, at("/pricing"))).toBeNull();
  });

  it("drops everything raised in the app, on token pages or for another page's address", () => {
    for (const path of ["/app", "/app/receipts/r1", "/admin", "/reset-password", "/pay"]) {
      const there = { $current_url: `${origin}${path}`, $pathname: path };
      expect(filterVisitorEvent(event("$pageview", there), at(path)), path).toBeNull();
      // An address from before the navigation, and the other way round.
      expect(filterVisitorEvent(event("$pageleave"), at(path)), path).toBeNull();
      expect(filterVisitorEvent(event("$web_vitals", there), at("/")), path).toBeNull();
    }
    const elsewhere = event("$pageview", { $current_url: `${origin}.evil.example/pricing` });
    expect(filterVisitorEvent(elsewhere, at("/pricing"))).toBeNull();
    expect(filterVisitorEvent(event("$pageview", { $current_url: undefined }), at("/"))).toBeNull();
  });

  it("sends only page views and leaves from the receipt-to-CSV page", () => {
    const there = {
      $current_url: `${origin}/receipt-to-csv`,
      $pathname: "/receipt-to-csv",
    };
    const here = at("/receipt-to-csv");
    expect(filterVisitorEvent(event("$pageview", there), here)).not.toBeNull();
    expect(filterVisitorEvent(event("$pageleave", there), here)).not.toBeNull();
    for (const name of ["$autocapture", "$rageclick", "$web_vitals"]) {
      expect(filterVisitorEvent(event(name, there), here), name).toBeNull();
      expect(filterVisitorEvent(event(name, there), at("/")), name).toBeNull();
      expect(filterVisitorEvent(event(name), here), name).toBeNull();
    }
  });
});

describe("what an event carries", () => {
  const sent = (properties: Record<string, unknown>, name = "$pageview") =>
    filterVisitorEvent(event(name, properties), at("/pricing"))!;

  it("cuts every address to its path and keeps campaign tags", () => {
    const { properties } = sent({
      $current_url: `${origin}/pricing?email=ada@example.com#plans`,
      $referrer: "https://news.example/story?user=ada#top",
      $referring_domain: "news.example",
      $session_entry_url: `${origin}/?redirect=/app/receipts/r1`,
      $external_click_url: "https://github.com/x?token=1",
      $session_entry_utm_source: "newsletter",
      utm_source: "newsletter",
      utm_term: null,
      $web_vitals_LCP_event: {
        name: "LCP",
        value: 1200,
        $current_url: `${origin}/pricing?q=1`,
        attribution: { target: "h1.title" },
      },
    });
    expect(properties).toMatchObject({
      $current_url: `${origin}/pricing`,
      $referrer: "https://news.example/story",
      $referring_domain: "news.example",
      $session_entry_url: `${origin}/`,
      $external_click_url: "https://github.com/x",
      $session_entry_utm_source: "newsletter",
      utm_source: "newsletter",
      $web_vitals_LCP_event: { name: "LCP", value: 1200, $current_url: `${origin}/pricing` },
    });
    expect(JSON.stringify(properties)).not.toMatch(/[?#]|attribution/);
    expect(properties).not.toHaveProperty("utm_term");
  });

  it("never carries an app page's title or address after leaving the app", () => {
    const result = sent({
      title: "Cafe Merchant · ReceiptOCR",
      $title: "Cafe Merchant",
      $referrer: `${origin}/app/receipts/r1`,
      $prev_pageview_pathname: "/app/receipts/r1",
      $session_entry_url: `${origin}/app/receipts/r1?tab=items`,
      $session_entry_pathname: "/app/receipts/r1",
      $session_entry_referrer: `${origin}/admin/users/u1`,
      $initial_pathname: "/app/receipts/r1",
      $web_vitals_CLS_event: { $current_url: `${origin}/app/receipts/r1`, value: 0 },
    });
    expect(JSON.stringify(result)).not.toMatch(/Merchant|receipts\/|admin|ada@/);
    expect(Object.keys(result).sort()).toEqual(["event", "properties", "timestamp", "uuid"]);
  });

  it("sends time and scrolling only for a public previous page", () => {
    const visit = { $prev_pageview_id: "p1", $prev_pageview_duration: 42 };
    const scroll = { $prev_pageview_max_scroll_percentage: 0.8 };
    const from = (pathname?: string) => {
      const { properties } = sent({ ...visit, ...scroll, $prev_pageview_pathname: pathname });
      return Object.fromEntries(
        Object.entries(properties).filter(([key]) => key.startsWith("$prev_pageview_")),
      );
    };
    expect(from("/")).toEqual({ ...visit, ...scroll, $prev_pageview_pathname: "/" });
    expect(from("/app/receipts/r1")).toEqual({});
    expect(from(undefined)).toEqual({});
  });

  it("drops ad click ids, search terms and any property that isn't listed", () => {
    const { properties } = sent({
      gclid: "g1",
      fbclid: "f1",
      $session_entry_gclid: "g1",
      ph_keyword: "ada lovelace receipts",
      note: "x",
      $page_title: "Cafe Merchant",
      $el_label: "typed",
      $fbc: "f1",
      $prev_pageview_title: "Cafe Merchant",
      $session_entry_title: "Cafe Merchant",
      $input_value: "typed",
    });
    expect(Object.keys(properties).sort()).toEqual([
      "$current_url",
      "$pathname",
      "distinct_id",
      "token",
    ]);
  });

  it("cleans the addresses in a clicked element and keeps its text", () => {
    const chain = [
      `a.btn:attr__class="btn"attr__href="/sign-up?from=receipt-to-csv"attr__id="cta"href="/sign-up?from=receipt-to-csv"nth-child="1"text="Start \\"free\\"? href=/x"`,
      `a:attr__href="${origin}/app/receipts/r1#items"href="${origin}/app/receipts/r1#items"text="/month"`,
      `a:attr__href="https://github.com/x?token=1"href="https://github.com/x?token=1"`,
      `a:attr__href="mailto:help@example.com?subject=Hi"href="mailto:help@example.com?subject=Hi"`,
      `img:attr__src="/_next/image?url=%2Fhero.webp&w=640"attr__alt="A receipt"`,
    ].join(";");
    const { properties } = sent(
      { $elements_chain: chain, $elements: [{ attr__href: "/x?token=1" }], $el_text: "Start" },
      "$autocapture",
    );
    expect(properties.$elements_chain).toBe(
      [
        `a.btn:attr__class="btn"attr__href="/sign-up"attr__id="cta"href="/sign-up"nth-child="1"text="Start \\"free\\"? href=/x"`,
        `a:attr__href="/app"href="/app"text="/month"`,
        `a:attr__href="https://github.com/x"href="https://github.com/x"`,
        `a:attr__href="mailto:help@example.com"href="mailto:help@example.com"`,
        `img:attr__src="/_next"attr__alt="A receipt"`,
      ].join(";"),
    );
    expect(properties).not.toHaveProperty("$elements");
    expect(properties.$el_text).toBe("Start");
  });
});
