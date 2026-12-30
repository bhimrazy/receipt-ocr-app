import { describe, expect, it } from "vitest";
import type { Usage } from "@/components/usage-meter";
import { DEFAULT_PLANS, type PlanTable } from "@/lib/plans";
import {
  ASK_OWNER,
  bannerCopy,
  comparisonRows,
  homeCardCopy,
  limitUpgradeLine,
  proOpensSoon,
  usedLine,
} from "@/lib/upgrade-copy";

const usage = (used: number, over: Partial<Usage> = {}): Usage => ({
  period: "month",
  scope: "user",
  used,
  limit: 100,
  resetsAt: new Date("2026-12-01T00:00:00Z"),
  day: { used: 0, limit: 20 },
  blocked: null,
  opensAt: new Date("2026-12-01T00:00:00Z"),
  ...over,
});

// What an admin might save in Plan limits: every number differs from the defaults.
const edited: PlanTable = {
  free: { ...DEFAULT_PLANS.free, receiptsPerDay: 15, receiptsPerMonth: 60, membersPerWorkspace: 3 },
  pro: {
    ...DEFAULT_PLANS.pro,
    receiptsPerDay: 150,
    receiptsPerMonth: 750,
    membersPerWorkspace: 12,
    workspaces: 3,
  },
};

describe("upgrade copy", () => {
  it("words the comparison from the saved limits, per workspace on both plans", () => {
    expect(comparisonRows(edited)).toEqual([
      { label: "Scans a month", free: "60", pro: "750" },
      { label: "Scans a day", free: "15", pro: "150" },
      { label: "Members", free: "3", pro: "12" },
      { label: "Storage", free: "100 MB", pro: "5 GB" },
      { label: "Workspaces you can own", free: "1", pro: "3" },
    ]);
  });

  it("says when a plan has no monthly limit", () => {
    const rows = comparisonRows({
      free: { ...edited.free, receiptsPerMonth: null },
      pro: edited.pro,
    });
    expect(rows[0]).toEqual({ label: "Scans a month", free: "No limit", pro: "750" });
  });

  it("tells the near card what is left, when it resets and what Pro gives", () => {
    expect(homeCardCopy(usage(85), edited.pro)).toEqual({
      badge: "85 / 100 scans",
      title: "15 free scans left this month",
      body: "Resets 1 December. Pro gives this workspace 750 scans a month for $9.",
      action: "Upgrade to Pro",
    });
    expect(homeCardCopy(usage(99), edited.pro).title).toBe("1 free scan left this month");
  });

  it("says Pro opens soon, with its allowance, while checkout is closed", () => {
    expect(proOpensSoon(edited.pro)).toBe("Pro, with 750 scans a month, opens soon.");
    expect(ASK_OWNER).not.toMatch(/upgrade/i);
  });

  it("doesn't say this workspace used them when some were in the owner's other workspaces", () => {
    const shared = { scope: "workspace", elsewhere: true, limit: 50 } as const;
    expect(bannerCopy(usage(50, { ...shared, blocked: "month" }), edited.pro)?.body).toMatch(
      /^This month's 50 Free scans are used\. Uploads open on 1 December\./,
    );
    // The day has its own answer: the month's scans elsewhere may be from earlier days.
    const today = (elsewhere: boolean) =>
      usage(30, { ...shared, blocked: "day", day: { used: 20, limit: 20, elsewhere } });
    expect(bannerCopy(today(true), edited.pro)?.body).toMatch(/^Today's 20 Free scans are used\. /);
    expect(bannerCopy(today(false), edited.pro)?.body).toMatch(
      /^This workspace has used today's 20 Free scans\. /,
    );
  });

  it("names the window and when uploads open in the banner", () => {
    expect(bannerCopy(usage(100, { blocked: "month" }), edited.pro)).toEqual({
      body: "You've used all 100 Free scans this month. Uploads open on 1 December. Pro gives this workspace 750 scans a month, up to 150 a day.",
      opens: "1 December",
    });
    const day = bannerCopy(
      usage(40, {
        blocked: "day",
        day: { used: 20, limit: 20 },
        opensAt: new Date("2026-11-10T00:00:00Z"),
      }),
      edited.pro,
    );
    expect(day?.body).toBe(
      "You've used today's 20 Free scans. Uploads open at 00:00 UTC. Pro allows up to 150 a day in this workspace.",
    );
    expect(
      bannerCopy(usage(50, { blocked: "month", scope: "workspace", limit: 50 }), edited.pro)?.body,
    ).toMatch(/^This workspace has used all 50 Free scans this month\./);
    expect(bannerCopy(usage(5, { blocked: "pool" }), edited.pro)?.body).toContain(
      "Pro workspaces don't use it.",
    );
    expect(bannerCopy(usage(5, { blocked: "global" }), edited.pro)).toBeNull();
  });

  it("adds the owner's line to the upload panel's limit state", () => {
    expect(limitUpgradeLine(usage(100, { blocked: "month" }), edited.pro)).toBe(
      "Pro gives this workspace 750 scans a month for $9.",
    );
    expect(limitUpgradeLine(usage(40, { blocked: "day" }), edited.pro)).toBe(
      "Pro allows up to 150 a day in this workspace.",
    );
    expect(limitUpgradeLine(usage(5, { blocked: "pool" }), edited.pro)).toBeNull();
  });

  it("says today for a plan counted by the day", () => {
    expect(usedLine(usage(84))).toBe("84 / 100 used this month");
    expect(usedLine(usage(12, { period: "day", limit: 20 }))).toBe("12 / 20 used today");
  });
});
