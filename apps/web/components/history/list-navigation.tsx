"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useTransition } from "react";
import { clearFilterParams } from "./history-href";

type ListNavigation = {
  /** A filter or sort change is on its way. */
  pending: boolean;
  /** The list's query once the changes on their way have landed. */
  current: () => URLSearchParams;
  /** Changes that query and goes to page 1 of it. */
  navigate: (change: (params: URLSearchParams) => void) => void;
  /** Drops search and every filter, keeping sort and page size. */
  clear: () => void;
  /** The toolbar's filter button, where focus goes after `clear`. */
  filterButton: React.RefObject<HTMLButtonElement | null>;
};

const ListNavigationContext = createContext<ListNavigation | null>(null);

/**
 * The one way the list's controls change the URL. `useSearchParams` still holds the old query
 * while a change loads, so a second change built from it would undo the first.
 */
export function ListNavigationProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const latest = useRef<string | null>(null);
  const filterButton = useRef<HTMLButtonElement>(null);

  // Anything that moves the URL (our change landing, Back, a link) replaces what was on its way.
  useEffect(() => {
    latest.current = null;
  }, [searchParams]);
  // So does a change that ends without moving it.
  useEffect(() => {
    if (!pending) latest.current = null;
  }, [pending]);

  const current = () => new URLSearchParams(latest.current ?? window.location.search);

  function navigate(change: (params: URLSearchParams) => void) {
    const params = current();
    change(params);
    params.delete("page");
    const qs = params.toString();
    latest.current = qs;
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function clear() {
    navigate(clearFilterParams);
    const button = filterButton.current;
    // Hidden from lg, where the filters are on the page.
    if (button?.offsetParent) button.focus();
    else document.getElementById("history-search")?.focus();
  }

  return (
    <ListNavigationContext.Provider value={{ filterButton, pending, current, navigate, clear }}>
      {children}
    </ListNavigationContext.Provider>
  );
}

export function useListNavigation() {
  const value = useContext(ListNavigationContext);
  if (!value) throw new Error("useListNavigation needs ListNavigationProvider");
  return value;
}
