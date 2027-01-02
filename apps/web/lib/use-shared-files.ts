import { useEffect, useRef, useState, type RefObject } from "react";
import { hasSharedFiles, takeSharedFiles, type Share } from "@/lib/share-target";

// Set by public/sw.js (`failed`) and app/share-target/route.ts (`unavailable`).
const SHARE_PROBLEMS: Record<string, string> = {
  failed: "The shared files didn't come through. Add them here instead.",
  unavailable:
    "Sharing to ReceiptOCR isn't ready on this device yet. Add the files here instead; sharing works after the app has been opened once.",
};

/** The notice for a `?shared=` value; own keys only, so `__proto__` and `constructor` show nothing. */
export function shareProblem(status: string | null): string | null {
  return status && Object.hasOwn(SHARE_PROBLEMS, status) ? SHARE_PROBLEMS[status]! : null;
}

/** The page's `?shared=` value, dropped from the address so a reload doesn't repeat its notice. */
function takeShareStatus(): string | null {
  const url = new URL(location.href);
  const status = url.searchParams.get("shared");
  if (status) {
    url.searchParams.delete("shared");
    history.replaceState(history.state, "", url);
  }
  return status;
}

/** Whether the visitor shared files that can't be added now (a limit is reached). Takes none. */
export function useShareWaiting(): boolean {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const arrived = takeShareStatus() !== null;
    void hasSharedFiles().then((stored) => {
      if (arrived || stored) setWaiting(true);
    });
  }, []);
  return waiting;
}

/**
 * Files shared to the app (Android share sheet), held back until the visitor keeps them: any site
 * can POST to /share-target, so nothing joins the queue unseen. `keep` puts them into `input`, a
 * file input, and fires its change event, so they are prepared and checked like picked files.
 * Runs once, on mount, and does not depend on `?shared=1`, which sign-in or a redirect may drop.
 * With no input rendered (`useShareWaiting`), the files stay stored until they expire.
 */
export function useSharedFiles(input: RefObject<HTMLInputElement | null>) {
  const [share, setShare] = useState<Share>({ files: [], leftOut: 0 });
  const [problem, setProblem] = useState<string | null>(null);
  // A ref survives Strict Mode's second effect run, so the files are taken (and cleared) once.
  const taken = useRef(false);
  useEffect(() => {
    if (!input.current || taken.current) return;
    taken.current = true;
    const status = takeShareStatus();
    void takeSharedFiles().then((shared) => {
      setProblem(shareProblem(status));
      setShare(shared);
    });
  }, [input]);

  function keep() {
    if (input.current && share.files.length > 0) pick(input.current, share.files);
    discard();
  }

  function discard() {
    setShare({ files: [], leftOut: 0 });
  }

  return { ...share, problem, keep, discard };
}

/** Sets the input's files as if the visitor had picked them, firing its change handler. */
function pick(input: HTMLInputElement, files: File[]) {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
