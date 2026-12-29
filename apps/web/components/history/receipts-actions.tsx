"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import {
  Drawer,
  DrawerAction,
  DrawerContent,
  DrawerDescription,
  DrawerGroup,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@receipt-ocr/ui/components/drawer";
import { Download, Ellipsis, FolderCog, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppBarActions } from "@/components/app-nav";
import type { HistoryFilters } from "@/lib/receipts";
import { exportMatching } from "./api";
import { notifyExport } from "./export-notice";
import { isFiltered } from "./history-href";
import type { ListView } from "./list-view";
import { PhoneSelectButton, useSelection } from "./selection-context";

/** The list's app-bar controls on phones: Select, and a sheet with what the header holds elsewhere. */
export function PhoneListActions({ filters, view }: { filters: HistoryFilters; view: ListView }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // The selection bar has its own Export, so two would read as the same thing.
  const { selecting } = useSelection();

  async function save() {
    setOpen(false);
    setBusy(true);
    notifyExport(await exportMatching(filters, view));
    setBusy(false);
  }

  return (
    <AppBarActions>
      <PhoneSelectButton />
      <Drawer onOpenChange={setOpen} open={open && !selecting}>
        <DrawerTrigger
          aria-busy={busy}
          render={
            <Button
              aria-label="More actions"
              className={selecting ? "hidden" : "md:hidden"}
              size="icon"
              variant="ghost"
            />
          }
        >
          {busy ? (
            <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : (
            <Ellipsis aria-hidden="true" />
          )}
        </DrawerTrigger>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Receipts</DrawerTitle>
            <DrawerDescription className="sr-only">Actions for the list</DrawerDescription>
          </DrawerHeader>
          <DrawerGroup>
            <DrawerAction disabled={busy} onClick={() => void save()}>
              <Download aria-hidden="true" />
              {isFiltered(filters) ? "Export filtered CSV" : "Export CSV"}
            </DrawerAction>
            <DrawerAction
              onClick={() => setOpen(false)}
              render={<Link href="/app/receipts/groups" />}
            >
              <FolderCog aria-hidden="true" />
              Manage groups
            </DrawerAction>
          </DrawerGroup>
        </DrawerContent>
      </Drawer>
    </AppBarActions>
  );
}
