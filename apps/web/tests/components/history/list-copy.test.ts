import { describe, expect, it } from "vitest";
import { activeFilters, countLine, noMatch } from "@/components/history/list-copy";

describe("countLine", () => {
  it("counts the workspace only when nothing is filtered", () => {
    expect(countLine(1, false)).toBe("1 receipt in this workspace");
    expect(countLine(1200, false)).toBe("1,200 receipts in this workspace");
    expect(countLine(3, true)).toBe("3 matching receipts");
    expect(countLine(1, true)).toBe("1 matching receipt");
  });

  it("says nothing when nothing is listed", () => {
    expect(countLine(0, true)).toBeNull();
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
    expect(active[0]!.remove).toEqual({ category: undefined });
    expect(active[2]!.remove).toEqual({ groups: ["g2"] });
  });

  it("is empty without sheet filters", () => {
    expect(activeFilters({ q: "x", status: "failed" }, null)).toEqual([]);
  });
});
