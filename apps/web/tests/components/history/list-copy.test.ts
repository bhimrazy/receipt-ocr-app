import { describe, expect, it } from "vitest";
import { clearFilterParams } from "@/components/history/history-href";
import { activeFilters, countLine, noMatch, removeFilter } from "@/components/history/list-copy";

describe("countLine", () => {
  it("counts the workspace only when nothing is filtered", () => {
    expect(countLine(1, false)).toEqual({ count: "1 receipt", workspace: true, order: null });
    expect(countLine(1200, false)?.count).toBe("1,200 receipts");
    expect(countLine(3, true)).toMatchObject({ count: "3 matching receipts", workspace: false });
    expect(countLine(1, true)?.count).toBe("1 matching receipt");
  });

  it("names a sort other than the default", () => {
    expect(countLine(10, false, { by: "total", dir: "desc" })?.order).toBe("total highest first");
    expect(countLine(10, true, { by: "merchant", dir: "asc" })?.order).toBe("merchant A to Z");
  });

  it("says when nothing matches, and never counts zero", () => {
    expect(countLine(0, true)?.count).toBe("No matching receipts");
    expect(countLine(0, false)).toBeNull();
  });
});

describe("noMatch", () => {
  it("names the search and offers to clear it", () => {
    expect(noMatch({ q: "coffee" })).toMatchObject({
      title: "No receipts match “coffee”",
      clear: "Clear search",
    });
  });

  it("says filters are narrowing a search too, and clears everything", () => {
    expect(noMatch({ q: "coffee", status: "reviewed" })).toMatchObject({
      title: "No receipts match “coffee” with these filters",
      clear: "Clear filters",
    });
    expect(noMatch({ groups: ["g1"] })).toMatchObject({
      title: "No receipts match these filters",
      clear: "Clear filters",
    });
  });
});

describe("activeFilters", () => {
  it("lists what the filter sheet set, each with how to remove it", () => {
    const groups = [{ id: "g1", name: "Trip", color: "blue" }] as never;
    const active = activeFilters(
      {
        q: "x",
        status: "reviewed",
        category: "Groceries",
        from: "2026-10-01",
        groups: ["g1", "g2"],
      },
      groups,
    );
    // Search and status have their own controls on screen.
    expect(active.map((item) => item.label)).toEqual([
      "Groceries",
      "From 1 Oct 2026",
      "Trip",
      "Group",
    ]);
  });

  it("removes one filter from the query it is given, one group at a time", () => {
    const [category, first, second] = activeFilters(
      { category: "Groceries", groups: ["g1", "g2"] },
      null,
    );
    const params = new URLSearchParams("category=Groceries&group=g1&group=g2&sort=total");
    removeFilter(params, first!);
    expect(params.toString()).toBe("category=Groceries&sort=total&group=g2");
    removeFilter(params, second!);
    removeFilter(params, category!);
    expect(params.toString()).toBe("sort=total");
  });

  it("clears every filter but keeps sort and page size", () => {
    const params = new URLSearchParams(
      "q=a&status=failed&category=b&from=c&to=d&group=g1&group=g2&page=3&size=50&sort=total&dir=asc",
    );
    clearFilterParams(params);
    expect(params.toString()).toBe("size=50&sort=total&dir=asc");
  });

  it("is empty without sheet filters", () => {
    expect(activeFilters({ q: "x", status: "failed" }, null)).toEqual([]);
  });
});
