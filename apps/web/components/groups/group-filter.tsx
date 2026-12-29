"use client";

import type { ReceiptGroup } from "@receipt-ocr/core/group-rules";
import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { FolderCog, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { GroupDot } from "./group-chip";

/**
 * History's group chips: each toggles `?group=<id>` (several mean "in any of
 * them"). Also the way to the Groups page.
 */
export function GroupFilter({
  groups,
  selectedIds,
  stacked = false,
}: {
  groups: ReceiptGroup[];
  selectedIds: string[];
  /** In the filter sheet: chips wrap, with "Manage groups" below. */
  stacked?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const active = new Set(selectedIds);

  function navigate(params: URLSearchParams) {
    params.delete("page");
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function toggle(id: string) {
    const params = new URLSearchParams(searchParams.toString());
    const next = active.has(id) ? selectedIds.filter((g) => g !== id) : [...selectedIds, id];
    params.delete("group");
    for (const g of next) params.append("group", g);
    navigate(params);
  }

  function clearGroups() {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("group");
    navigate(params);
  }

  return (
    <div
      aria-busy={pending}
      className={cn("flex flex-col gap-2", !stacked && "mb-5 sm:flex-row sm:items-center")}
    >
      {groups.length > 0 ? (
        <div
          aria-label="Filter by group"
          className={cn(
            "-mx-1 flex min-w-0 flex-1 gap-2 px-1 py-0.5",
            stacked ? "flex-wrap" : "scroll-fade-x overflow-x-auto",
          )}
          role="group"
        >
          {groups.map((group) => {
            const on = active.has(group.id);
            return (
              <button
                aria-pressed={on}
                className={cn(
                  buttonVariants({ size: "sm", variant: on ? "secondary" : "ghost" }),
                  "max-w-56 shrink-0 border-border",
                  on && "border-primary/40 text-foreground",
                )}
                key={group.id}
                onClick={() => toggle(group.id)}
                type="button"
              >
                <GroupDot color={group.color} />
                <span className="truncate">{group.name}</span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {group.receiptCount}
                </span>
              </button>
            );
          })}
          {active.size > 0 ? (
            <button
              className={cn(buttonVariants({ size: "sm", variant: "ghost" }), "shrink-0")}
              onClick={clearGroups}
              type="button"
            >
              <X aria-hidden="true" />
              All groups
            </button>
          ) : null}
        </div>
      ) : (
        <p className="flex-1 text-sm text-muted-foreground">
          Group receipts by trip, client or year: tick them, then choose Add to group.
        </p>
      )}
      <div className="flex shrink-0 gap-2">
        <Link
          className={buttonVariants({ size: "sm", variant: "ghost" })}
          href="/app/receipts/groups"
        >
          <FolderCog aria-hidden="true" />
          Manage groups
        </Link>
      </div>
    </div>
  );
}
