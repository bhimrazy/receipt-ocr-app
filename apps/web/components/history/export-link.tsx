"use client";

import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import type { HistoryFilters } from "@/lib/receipts";
import { exportMatching } from "./api";
import { notifyExport } from "./export-notice";
import { exportHref, isFiltered } from "./history-href";
import type { ListView } from "./list-view";

/** Exports every receipt in the list. Still a link, so it works before the page's script runs. */
export function ExportLink({ filters, view }: { filters: HistoryFilters; view: ListView }) {
  const [busy, setBusy] = useState(false);

  async function save(event: React.MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    notifyExport(await exportMatching(filters, view));
    setBusy(false);
  }

  return (
    <a
      aria-busy={busy}
      aria-disabled={busy}
      className={cn(
        buttonVariants({ variant: "outline" }),
        busy && "pointer-events-none opacity-50",
      )}
      href={exportHref(filters, view)}
      onClick={(event) => void save(event)}
    >
      {busy ? (
        <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      ) : (
        <Download aria-hidden="true" />
      )}
      {isFiltered(filters) ? "Export filtered CSV" : "Export CSV"}
    </a>
  );
}
