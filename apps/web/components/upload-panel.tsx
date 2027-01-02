"use client";

import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { Alert } from "@receipt-ocr/ui/components/alert";
import { Card } from "@receipt-ocr/ui/components/card";
import { notify } from "@receipt-ocr/ui/components/toast";
import { cn } from "@receipt-ocr/ui/lib/utils";
import {
  Camera,
  Check,
  CircleAlert,
  Clock,
  FileText,
  HardDrive,
  ImageUp,
  Loader2,
  RotateCcw,
  ScanText,
  Upload,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { FREE_FAILED_ROUNDS, formatStorage, SHARED_FREE_SCANS } from "@receipt-ocr/core/plans";
import type { ReviewImage } from "@/components/capture/review-sheet";
import type { CapturedShot } from "@/components/capture/camera-sheet";
import type { CropSource } from "@/lib/capture/crop-outcome";
import { formatTime } from "@/lib/format";
import {
  remainingSpan,
  stripNote,
  usageNote,
  usageRemaining,
  type Usage,
} from "@/components/usage-meter";
import { MeterActionView } from "@/components/upgrade/meter-action-view";
import { meterAction, storageAction, usageAction } from "@/lib/meter-action";
import { storageIsFull, storageStripNote } from "@/lib/storage-usage";
import { fitBatch } from "@/lib/capture/batch-limit";
import { createBatchQueue, type QueueItem } from "@/lib/capture/batch-queue";
import { cameraFlow, cameraMounted, reviewHidden } from "@/lib/capture/camera-flow";
import { browserCameraSupport, wantsCamera, type CameraSupport } from "@/lib/capture/camera";
import { originalQueue } from "@/lib/capture/original-queue";
import { receiptUpload, uploadReceipt, type ReceiptUpload } from "@/lib/capture/upload-receipt";
import { useHydrated } from "@/lib/use-hydrated";
import { useOnline } from "@/lib/use-online";
import { UploadLeaveGuard } from "@/components/upload-leave-guard";
import { ACCEPT, UPLOAD_LIMIT_BYTES, acceptedType, prepareFile } from "@/lib/upload-prep";
import { SharedFilesNotice, SharedFilesWaiting } from "@/components/shared-files-notice";
import { UpgradeTrigger } from "@/components/upgrade/upgrade-trigger";
import type { PlanId, PlanPolicy } from "@/lib/plans";
import {
  ASK_OWNER,
  limitUpgradeLine,
  proOpensSoon,
  proStorageOpensSoon,
  resetDay,
} from "@/lib/upgrade-copy";

// Loaded on first use, so the camera and editor don't weigh on the upload page.
const loadCamera = () => import("@/components/capture/camera-sheet");
const loadReview = () => import("@/components/capture/review-sheet");
const CameraSheet = dynamic(loadCamera, { ssr: false });
const ReviewSheet = dynamic(loadReview, { ssr: false });
/** Longest the camera stays under a review that never reports it is on screen. */
const HANDOVER_GUARD_MS = 5000;

// A batch keeps its own count and outcome, so new shots wait until the running one settles.
const BUSY_NOTICE = "Wait for the current upload to finish before scanning more receipts.";

const noSubscription = () => () => {};

/** A file ready to upload, carried by its queue item. */
type Queued = ReceiptUpload & { preview: string };

/** Rejects what the server would reject anyway, before spending a round trip on it. */
function typeRejection(file: File): string | null {
  return acceptedType(file) ? null : `${file.name} isn't a photo or PDF`;
}

/** Checked after preparation, since photos usually shrink well under the limit. */
function sizeRejection(file: File): string | null {
  if (file.size <= UPLOAD_LIMIT_BYTES) return null;
  const hint = acceptedType(file) === "application/pdf" ? " Try a smaller PDF or a photo." : "";
  return `${file.name} is ${formatStorage(file.size, "up")} (${formatStorage(UPLOAD_LIMIT_BYTES)} max).${hint}`;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * What the limit state may say about Pro. `offer`: who can act on it now, the owner (the
 * upgrade button) or a member (ask the owner); null while checkout is closed to this viewer,
 * when the card says Pro opens soon instead. `pro` is null on a Pro workspace.
 */
export type LimitPlan = {
  plan: PlanId;
  /** The viewer owns the workspace. */
  owner: boolean;
  /** The viewer may delete any receipt here (owner or admin); a member only their own. */
  manages: boolean;
  pro: PlanPolicy | null;
  offer: "owner" | "member" | null;
};

const linkClass =
  "font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:inline-flex max-md:min-h-11 max-md:items-center";

/** Shown instead of the drop zone when a limit, the Free plan's shared pool, or the service-wide cap is reached. */
function LimitReached({
  usage,
  resetsIn,
  plan,
}: {
  usage: Usage;
  resetsIn: string;
  plan: LimitPlan;
}) {
  const { title, body, scope } = limitCopy(usage, formatTime(usage.opensAt), resetsIn);
  const pro = usage.blocked === "global" ? null : plan.pro;
  const canBuy = pro !== null && plan.offer === "owner";
  const upgradeLine = pro ? limitUpgradeLine(usage, pro) : null;
  const action = meterAction({
    usage,
    plan: plan.plan,
    owner: plan.owner,
    audience: plan.offer,
  });
  const upgradeButton = canBuy && action === "upgrade-button";
  return (
    <Card className="flex flex-col items-center gap-4 border-warning/30 px-6 py-10 text-center sm:py-14">
      <span className="flex size-12 items-center justify-center rounded-full border border-warning/30 bg-warning/10 text-warning">
        <Clock aria-hidden="true" className="size-5" />
      </span>
      <div className="max-w-md">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{body}</p>
        {scope ? <p className="mt-2 text-xs text-muted-foreground">{scope}</p> : null}
        {pro && plan.offer === null ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {proOpensSoon(pro)}{" "}
            <Link className={linkClass} href="/pricing">
              Compare plans
            </Link>
          </p>
        ) : pro && plan.offer === "member" ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Only the workspace owner can upgrade this workspace. {ASK_OWNER}
          </p>
        ) : canBuy && upgradeLine ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {upgradeLine}
            {upgradeButton ? null : (
              <>
                {" "}
                <UpgradeTrigger
                  className="h-auto p-0 align-baseline max-md:min-h-11"
                  surface="limit"
                  variant="link"
                >
                  Upgrade
                </UpgradeTrigger>
              </>
            )}
          </p>
        ) : null}
        {action === "contact" ? (
          <div className="mt-3">
            <MeterActionView action="contact" opensSoon="" surface="limit" />
          </div>
        ) : null}
      </div>
      <div className="flex w-full max-w-xs flex-col gap-2">
        {upgradeButton ? (
          <UpgradeTrigger className="w-full" surface="limit">
            Upgrade to Pro
          </UpgradeTrigger>
        ) : null}
        <Link
          className={cn(
            buttonVariants({ variant: upgradeButton ? "outline" : "default" }),
            "w-full",
          )}
          href="/app/receipts"
        >
          Review receipts
        </Link>
      </div>
    </Card>
  );
}

/** The limit state's words: what happened, when uploads open, and whose scans they were. */
function limitCopy(
  usage: Usage,
  opens: string,
  resetsIn: string,
): { title: string; body: string; scope?: string } {
  const keep = "Your receipts are still here to check and export.";
  const reopens = `Uploads open again on ${resetDay(usage.opensAt)}, ${resetsIn}.`;
  switch (usage.blocked) {
    case "global":
      return {
        title: "Receipt scanning is paused for today",
        body: `The service has scanned as many receipts as it can today, for all accounts. This isn't a limit on your account. Uploads open again at ${opens}, ${resetsIn}.`,
      };
    case "pool":
      return {
        title: "Free scanning is busy today",
        body: `The Free plan's shared daily capacity is used up for today. Uploads open again at ${opens}, ${resetsIn}. ${keep}`,
      };
    case "month":
      if (usage.elsewhere)
        return {
          title: `This month's ${plural(usage.limit, "free scan")} are used`,
          body: `${SHARED_FREE_SCANS} ${reopens}`,
        };
      return usage.scope === "workspace"
        ? {
            title: "This workspace has reached its monthly limit",
            body: `Its ${plural(usage.limit, "scan")} for this month are used. ${reopens} ${keep}`,
          }
        : {
            title: `You've used this month's ${usage.limit} free scans`,
            body: `${reopens} ${keep}`,
            scope: "Free scans are counted per person, across every Free workspace you use.",
          };
    default: {
      const perDay = usage.day?.limit ?? usage.limit;
      const monthLeft = usage.period === "month" ? Math.max(0, usage.limit - usage.used) : null;
      const left = monthLeft === null ? "" : ` ${monthLeft} of ${usage.limit} are left this month.`;
      if (usage.scope === "workspace") {
        return {
          title: "Daily limit reached",
          body: `${(usage.day ?? usage).elsewhere ? `Today's ${plural(perDay, "free scan")} are used. ${SHARED_FREE_SCANS}` : `This workspace has used its ${plural(perDay, "scan")} for today.`} Uploads open again at ${opens}, ${resetsIn}.${left}`,
        };
      }
      return {
        title: "You've reached today's limit",
        body: `You've used all ${plural(perDay, "scan")} your plan includes today. Uploads open again at ${opens}, ${resetsIn}.${left} Your first ${FREE_FAILED_ROUNDS} failed scans don't count.`,
      };
    }
  }
}

/**
 * Shown instead of the drop zone while the workspace's storage is full and nothing is picked, so
 * nobody crops ten photos only to have them refused. Storage never resets: the way on is making
 * room, or Pro on Free.
 */
function StorageFull({ usage, plan }: { usage: Usage; plan: LimitPlan }) {
  const limit = formatStorage(usage.storage?.limitBytes ?? 0);
  const action = storageAction({
    usage,
    plan: plan.plan,
    owner: plan.owner,
    audience: plan.offer,
  });
  const upgradeButton = action === "upgrade-button";
  return (
    <Card className="flex flex-col items-center gap-4 border-warning/30 px-6 py-10 text-center sm:py-14">
      <span className="flex size-12 items-center justify-center rounded-full border border-warning/30 bg-warning/10 text-warning">
        <HardDrive aria-hidden="true" className="size-5" />
      </span>
      <div className="max-w-md">
        <h2 className="text-lg font-semibold">This workspace&apos;s storage is full</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {plan.manages
            ? `It has used all ${limit}. Delete receipts you no longer need to make room. Deleting doesn't give scans back.`
            : `It has used all ${limit}. Ask the owner to make room.`}
        </p>
        {upgradeButton && plan.pro ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Pro gives this workspace {formatStorage(plan.pro.storageBytes)} of storage.
          </p>
        ) : action ? (
          <div className="mt-3 text-sm">
            <MeterActionView
              action={action}
              opensSoon={plan.pro ? proStorageOpensSoon(plan.pro) : ""}
              surface="limit"
            />
          </div>
        ) : null}
      </div>
      <div className="flex w-full max-w-xs flex-col gap-2">
        {upgradeButton ? (
          <UpgradeTrigger className="w-full" surface="limit">
            Upgrade to Pro
          </UpgradeTrigger>
        ) : null}
        <Link
          className={cn(
            buttonVariants({ variant: upgradeButton ? "outline" : "default" }),
            "w-full",
          )}
          href="/app/receipts"
        >
          Review receipts
        </Link>
      </div>
    </Card>
  );
}

/**
 * On a phone, from NEAR_RATIO of either window: the room left and the usage card's action, so
 * the offer is one tap away without opening the account sheet.
 */
function PlanStrip({
  usage,
  plan,
  className,
}: {
  usage: Usage;
  plan: LimitPlan;
  className?: string;
}) {
  const notes = [stripNote(usage), storageStripNote(usage.storage)].filter(
    (note): note is string => note !== null,
  );
  if (notes.length === 0) return null;
  const picked = usageAction({
    usage,
    plan: plan.plan,
    owner: plan.owner,
    audience: plan.offer,
  });
  return (
    <div
      className={cn(
        "flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-warning/30 bg-warning/5 px-3 py-1.5 text-sm",
        className,
      )}
    >
      <p className="flex items-center gap-1.5">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />
        {notes.join(" · ")}
      </p>
      {picked ? (
        <MeterActionView
          action={picked.action}
          opensSoon={
            plan.pro
              ? picked.for === "storage"
                ? proStorageOpensSoon(plan.pro)
                : proOpensSoon(plan.pro)
              : ""
          }
          surface="home"
        />
      ) : null}
    </div>
  );
}

/** The plan state without the drop zone, for Home on a phone: the limit card, or the usage line from NEAR_RATIO. */
export function PlanState({
  usage,
  resetsIn,
  plan,
}: {
  usage: Usage;
  resetsIn: string;
  plan: LimitPlan;
}) {
  if (usage.blocked) return <LimitReached plan={plan} resetsIn={resetsIn} usage={usage} />;
  return <PlanStrip plan={plan} usage={usage} />;
}

/** Seconds until `until`, ticking while it's set. */
function useCountdown(until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

function ItemProgress({
  item,
  instant,
  onRetry,
}: {
  item: QueueItem;
  instant: boolean;
  onRetry: () => void;
}) {
  if (item.status === "uploading") {
    const pct = Math.round(item.progress * 100);
    return (
      <>
        <Loader2
          aria-hidden="true"
          className="size-3 shrink-0 animate-spin motion-reduce:animate-none"
        />
        <span>{pct < 100 ? "Uploading…" : instant ? "Scanning…" : "Finishing…"}</span>
        <span
          aria-label="Upload progress"
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={pct}
          className="h-1 w-16 overflow-hidden rounded-full bg-muted"
          role="progressbar"
        >
          <span
            className="block h-full bg-primary transition-[width] motion-reduce:transition-none"
            style={{ width: `${pct}%` }}
          />
        </span>
      </>
    );
  }
  if (item.status === "done") {
    return (
      <>
        <Check aria-hidden="true" className="size-3 text-primary" />
        Uploaded
      </>
    );
  }
  return (
    <>
      <CircleAlert aria-hidden="true" className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{item.error ?? "Upload failed"}</span>
      <button
        className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
        onClick={onRetry}
        type="button"
      >
        <RotateCcw aria-hidden="true" className="size-3" />
        Retry
      </button>
    </>
  );
}

export function UploadPanel({
  usage,
  resetsIn,
  batchMax,
  organizationId,
  keepsOriginals = false,
  plan = { plan: "pro", owner: false, manages: false, pro: null, offer: null },
}: {
  usage: Usage | null;
  /** The workspace this page was rendered for, sent with each upload. */
  organizationId?: string;
  /** The admin setting applies to this workspace; the server checks it again. */
  keepsOriginals?: boolean;
  plan?: LimitPlan;
  /** "in 6 hours", computed on the server so it matches what was rendered. */
  resetsIn: string;
  /** Images in one batch (camera plus picked files), from the plan. */
  batchMax: number;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [reviewing, setReviewingState] = useState<ReviewImage[]>([]);
  // Mirrors `reviewing` synchronously, with slots held by files still being prepared, so two
  // adds in quick succession both see the other and can't overfill the batch.
  const reviewingRef = useRef<ReviewImage[]>([]);
  const pendingRef = useRef(0);
  const [flow, flowEvent] = useReducer(cameraFlow, "closed");
  const cameraOpen = cameraMounted(flow);
  // A review that never reports it is shown must not leave the camera mounted for good.
  useEffect(() => {
    if (flow !== "leaving") return;
    const timer = window.setTimeout(() => flowEvent("reviewShown"), HANDOVER_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [flow]);
  // The reviewed photo the camera is replacing; it stays until a new shot arrives.
  const [retaking, setRetaking] = useState<string | null>(null);
  // Cancelling the phone's camera app fires no change event; the replacement is off.
  useEffect(() => {
    const input = cameraRef.current;
    const cancel = () => setRetaking(null);
    input?.addEventListener("cancel", cancel);
    return () => input?.removeEventListener("cancel", cancel);
  }, []);
  const [dragging, setDragging] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ count: number; receiptId?: string } | null>(null);
  // The queue owns the list: each row's file, preview and upload state.
  const [queue] = useState(() =>
    createBatchQueue<Queued, "instant" | "queued">({
      mode: "queued",
      upload: async (item, mode, onProgress, id) => {
        const outcome = await uploadReceipt(item, mode, onProgress, id);
        if (!outcome.ok && outcome.storage === "no-fit") {
          notify.warning(`Skipped ${item.file.name}`, { description: outcome.error });
        }
        return outcome;
      },
    }),
  );
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  useEffect(() => () => queue.dispose(), [queue]);
  const busy = snapshot.running;
  const capturing = cameraOpen || reviewing.length > 0;
  useEffect(() => {
    originalQueue.setBusy(busy || capturing);
    // Leaving the page frees the queue, so what it holds is sent and let go.
    return () => originalQueue.setBusy(false);
  }, [busy, capturing]);
  const pausedFor = useCountdown(snapshot.pausedUntil);

  const hydrated = useHydrated();
  // Offline, photos can still be taken, cropped and listed; only the upload waits.
  const online = useOnline();
  const support = useSyncExternalStore<CameraSupport>(
    noSubscription,
    browserCameraSupport,
    () => "unsupported",
  );

  // `?capture=1` (the Scan tab and the home-screen shortcut) opens the camera on every visit.
  // The parameter is dropped once used, so the next tap on Scan is a change again, and Back
  // from an opened receipt returns to the plain page instead of reopening the camera.
  const captureRequested = useSearchParams().get("capture") === "1";
  useEffect(() => {
    if (!captureRequested) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("capture");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    // Desktops just show the page; the camera is for touch devices.
    if (!wantsCamera() || browserCameraSupport() !== "ok") return;
    // Deferred: this re-renders with `captureRequested` false, which must not cancel it.
    queueMicrotask(() => {
      if (queue.getSnapshot().running) setNotice(BUSY_NOTICE);
      else flowEvent("open");
    });
  }, [captureRequested, queue]);

  // Object URLs for the thumbnails live until their row goes away.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const release = useCallback((gone: Queued[]) => {
    for (const { preview } of gone) {
      if (!preview) continue;
      URL.revokeObjectURL(preview);
      previews.current.delete(preview);
    }
  }, []);

  const items = snapshot.items;

  // When a run settles: a single instant upload opens its receipt; a batch clears what landed.
  useEffect(
    () =>
      queue.onSettle(() => {
        const done = queue.getSnapshot().items.filter((i) => i.status === "done");
        if (done.length === 0) {
          // The full state below comes from the server's count, so fetch it once storage is full.
          if (queue.getSnapshot().stoppedBy === "storage") router.refresh();
          return;
        }
        if (queue.getMode() === "instant") {
          if (done[0]?.receiptId) router.push(`/app/receipts/${done[0].receiptId}`);
          return;
        }
        release(queue.clearDone().map((i) => i.payload));
        setSuccess({ count: done.length, receiptId: done[0]?.receiptId });
        router.refresh();
      }),
    [queue, router, release],
  );

  if (usage?.blocked) {
    return (
      <>
        <SharedFilesWaiting again="when uploads open" />
        <LimitReached plan={plan} resetsIn={resetsIn} usage={usage} />
      </>
    );
  }
  const storageFull = usage?.storage !== undefined && storageIsFull(usage.storage);
  if (usage && storageFull && items.length === 0 && reviewing.length === 0) {
    return (
      <>
        <SharedFilesWaiting again="once there's room" />
        <StorageFull plan={plan} usage={usage} />
      </>
    );
  }

  const remaining = usage ? usageRemaining(usage) : null;
  const inBatch = items.length + reviewing.length;
  const room = Math.max(0, batchMax - inBatch);
  /** What the batch holds right now, including adds not yet rendered. */
  const inBatchNow = () =>
    queue.getSnapshot().items.length + reviewingRef.current.length + pendingRef.current;

  function setReviewing(next: (current: ReviewImage[]) => ReviewImage[]) {
    reviewingRef.current = next(reviewingRef.current);
    setReviewingState(reviewingRef.current);
  }

  /** Adds prepared files to the queue; returns how many were accepted. */
  function enqueue(files: File[], rejected: string[]) {
    const accepted: { id: string; payload: Queued }[] = [];
    for (const file of files) {
      const upload = receiptUpload(file, organizationId, keepsOriginals);
      const rejection = sizeRejection(file);
      if (rejection) {
        rejected.push(rejection);
        continue;
      }
      const preview = acceptedType(file) === "application/pdf" ? "" : URL.createObjectURL(file);
      if (preview) previews.current.add(preview);
      accepted.push({
        id: crypto.randomUUID(),
        payload: { ...upload, preview },
      });
    }
    queue.add(accepted);
    return accepted.length;
  }

  /** Photos go to review first; PDFs can't be edited, so they join the list directly. */
  async function addFiles(list: FileList | File[], source: CropSource = "library") {
    const rejected: string[] = [];
    const candidates: File[] = [];
    for (const file of Array.from(list)) {
      const rejection = typeRejection(file);
      if (rejection) rejected.push(rejection);
      else candidates.push(file);
    }
    // A retake through the phone's camera app replaces the photo; any other add leaves it be.
    const replaced = source === "camera_app" ? retaking : null;
    setRetaking(null);
    const fit = fitBatch(candidates, inBatchNow() - (replaced ? 1 : 0), batchMax);
    setSuccess(null);
    const isPdf = (f: File) => acceptedType(f) === "application/pdf";
    const pdfs = fit.kept.filter(isPdf);
    const photos = fit.kept.filter((f) => !isPdf(f));
    if (photos.length > 0) {
      setReviewing((current) =>
        withReplacement(
          current,
          replaced,
          photos.map((file) => ({ blob: file, name: file.name, source })),
        ),
      );
    }
    if (pdfs.length > 0) {
      pendingRef.current += pdfs.length;
      setPreparing(true);
      let ready: File[];
      try {
        ready = await Promise.all(pdfs.map((file) => prepareFile(file)));
      } finally {
        pendingRef.current -= pdfs.length;
        setPreparing(false);
      }
      enqueue(ready, rejected);
    }
    const parts = [rejected.length > 0 ? `Not added: ${rejected.join("; ")}.` : null, fit.notice];
    setNotice(parts.filter(Boolean).join(" ") || null);
  }

  function addShots(shots: CapturedShot[]) {
    const replaced = retaking;
    setRetaking(null);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    const fit = fitBatch(shots, inBatchNow() - (replaced ? 1 : 0), batchMax);
    // The camera stays under the review until the review has faded in over it.
    flowEvent(fit.kept.length > 0 ? "done" : "close");
    setNotice(fit.notice);
    setSuccess(null);
    setReviewing((all) =>
      withReplacement(
        all,
        replaced,
        fit.kept.map(({ blob, live, poster }, i) => ({
          blob,
          live,
          poster,
          name: `photo-${stamp}-${all.length + i + 1}.jpg`,
          source: "camera" as const,
        })),
      ),
    );
  }

  /**
   * `added` appended to `current`; the first one takes the place of photo `replaced` instead,
   * keeping its id so the review sheet stays mounted with every other photo's edits.
   */
  function withReplacement(
    current: ReviewImage[],
    replaced: string | null,
    added: Omit<ReviewImage, "id">[],
  ): ReviewImage[] {
    const [first, ...rest] = added;
    const swap = replaced !== null && first !== undefined && current.some((r) => r.id === replaced);
    return [
      ...(swap
        ? current.map((r) => (r.id === replaced ? { ...first, id: r.id, retaken: true } : r))
        : current),
      ...(swap ? rest : added).map((a) => ({ ...a, id: crypto.randomUUID() })),
    ];
  }

  function retake(id: string) {
    setRetaking(id);
    flowEvent("retake");
  }

  /** One file reads in the request and opens; more upload two at a time and read in the background. */
  function read() {
    setSuccess(null);
    queue.start(queue.getSnapshot().items.length === 1 ? "instant" : "queued");
  }

  function reviewed(files: File[]) {
    setReviewing(() => []);
    const rejected: string[] = [];
    const added = enqueue(files, rejected);
    setNotice(rejected.length > 0 ? `Not added: ${rejected.join("; ")}.` : null);
    if (added > 0 && navigator.onLine) read();
  }

  function openCamera() {
    setRetaking(null);
    if (busy) {
      setNotice(BUSY_NOTICE);
      return;
    }
    if (room === 0) {
      setNotice(fitBatch([null], inBatch, batchMax).notice);
      return;
    }
    if (support === "ok") flowEvent("open");
    else cameraRef.current?.click();
  }

  function remove(id: string) {
    release(items.filter((item) => item.id === id).map((i) => i.payload));
    queue.remove(id);
  }

  function clear() {
    release(items.map((i) => i.payload));
    for (const item of items) queue.remove(item.id);
    setNotice(null);
  }

  const locked = busy || preparing;
  const empty = items.length === 0;
  const count = snapshot.items.filter((i) => i.status === "waiting" || i.status === "error").length;
  // Sending the rest would only be refused again until something is deleted.
  const noRoom = snapshot.stoppedBy === "storage" && storageFull;
  const overLimit = remaining !== null && count > remaining;
  const single = items.length === 1;
  // Touch devices always get the camera button, falling back to the camera app when the
  // in-app camera can't run. Fine-pointer desktops never do (CAMERA_MEDIA_QUERY, in CSS).
  const instant = queue.getMode() === "instant";
  const heading = busy
    ? instant
      ? "Scanning"
      : "Uploading"
    : items.length > 0 && items.every((i) => i.status === "done")
      ? "Done"
      : "Ready to scan";
  const prefetchCamera = () => {
    void loadCamera();
    void loadReview();
  };

  return (
    <div className="flex flex-col gap-4" data-ready={hydrated ? "" : undefined}>
      {usage ? (
        <PlanStrip className="hidden max-md:flex pointer-coarse:flex" plan={plan} usage={usage} />
      ) : null}
      {/* Above the drop zone: the list it reports on is gone, and below it a phone shows nothing. */}
      {success ? (
        <Alert className="px-4 py-3" variant="success">
          <Check aria-hidden="true" />
          <p>
            {success.count === 1
              ? "1 receipt uploaded. It's being scanned now."
              : `${success.count} receipts uploaded. They're being scanned now.`}{" "}
            <Link
              className="font-medium underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center"
              href={
                success.count === 1 && success.receiptId
                  ? `/app/receipts/${success.receiptId}`
                  : "/app/receipts"
              }
            >
              {success.count === 1 && success.receiptId
                ? "Open the receipt"
                : "See them in Receipts"}
            </Link>
          </p>
        </Alert>
      ) : null}
      <Card
        aria-describedby="upload-hint"
        aria-label="Add receipt photos or PDFs"
        className={cn(
          "relative cursor-pointer border-2 border-dashed text-center transition outline-none focus-visible:ring-2 focus-visible:ring-ring",
          empty ? "px-5 py-8 sm:py-12" : "p-4",
          dragging
            ? "border-primary bg-primary/5"
            : "border-input/60 bg-card hover:border-primary/50",
        )}
        onClick={(event) => {
          // The file inputs sit inside this card, so their own clicks (the camera-app fallback)
          // bubble here; opening the plain picker as well would replace the camera.
          if (event.target instanceof HTMLInputElement) return;
          if (!locked) inputRef.current?.click();
        }}
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => {
          event.preventDefault();
          if (!locked) setDragging(true);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!locked) void addFiles(event.dataTransfer.files);
        }}
        onKeyDown={(event) => {
          if (!locked && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
        aria-disabled={locked}
        role="button"
        tabIndex={0}
      >
        <input
          accept={ACCEPT}
          className="hidden"
          disabled={locked}
          multiple
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = "";
          }}
          ref={inputRef}
          type="file"
        />
        {/* The phone's own camera app: the fallback when the in-app camera can't run. */}
        <input
          accept={ACCEPT}
          capture="environment"
          disabled={locked}
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files, "camera_app");
            event.target.value = "";
          }}
          ref={cameraRef}
          type="file"
        />
        <div className={cn("flex items-center", empty ? "flex-col" : "flex-row gap-3 text-left")}>
          <span
            className={cn(
              "flex shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/10 text-primary",
              empty ? "mb-4 size-14" : "size-10",
            )}
          >
            <Upload aria-hidden="true" className={empty ? "size-6" : "size-4"} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {empty ? (
                <>
                  <span className="max-md:hidden pointer-coarse:hidden">
                    Drop receipt photos or PDFs here, or click to choose
                  </span>
                  <span className="hidden max-md:inline pointer-coarse:inline">
                    Take photos or choose files
                  </span>
                </>
              ) : (
                "Add more receipts"
              )}
            </p>
            <p className="mt-1 text-sm text-muted-foreground" id="upload-hint">
              Photos of any size, which you can crop and straighten, or PDFs up to{" "}
              <span className="whitespace-nowrap">{formatStorage(UPLOAD_LIMIT_BYTES)}</span>. Up to{" "}
              {batchMax} at a time.
            </p>
            <p aria-live="polite" className="mt-1 text-sm text-muted-foreground">
              {preparing ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2
                    aria-hidden="true"
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                  />
                  Preparing…
                </span>
              ) : null}
            </p>
          </div>
        </div>
      </Card>

      <div className="hidden w-full gap-2 max-md:flex max-md:flex-col pointer-coarse:flex">
        <Button
          disabled={locked}
          onClick={openCamera}
          onFocus={prefetchCamera}
          onPointerEnter={prefetchCamera}
          type="button"
        >
          <Camera aria-hidden="true" />
          Take photos
        </Button>
        <Button
          disabled={locked}
          onClick={() => inputRef.current?.click()}
          type="button"
          variant="outline"
        >
          <ImageUp aria-hidden="true" />
          Choose files
        </Button>
      </div>

      <SharedFilesNotice input={inputRef} />
      {notice ? (
        <Alert className="px-4 py-3" variant="warning">
          {notice}
        </Alert>
      ) : null}
      {snapshot.stopped ? (
        <Alert className="px-4 py-3" variant="destructive">
          <CircleAlert aria-hidden="true" />
          <p>
            {snapshot.stopped}
            {snapshot.stoppedBy === "storage"
              ? " These are still in the list; scan them once there's room."
              : snapshot.stoppedBy === "limit"
                ? " The rest are still here; scan them when your limit resets."
                : null}
          </p>
        </Alert>
      ) : null}
      {!empty ? (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-border py-2 pr-2 pl-4">
            <h2 className="text-sm font-medium">
              {heading}{" "}
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {items.length}
              </span>
            </h2>
            <Button disabled={busy} onClick={clear} size="sm" variant="ghost">
              Remove all
            </Button>
          </div>
          <ul aria-label="Receipts to scan" className="divide-y divide-border">
            {items.map((item) => {
              return (
                <li className="flex items-center gap-3 py-2 pr-2 pl-4" key={item.id}>
                  {item.payload.preview ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL
                    <img
                      alt=""
                      className="size-11 shrink-0 rounded-md border border-border bg-muted object-cover"
                      src={item.payload.preview}
                    />
                  ) : (
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                      <FileText aria-hidden="true" className="size-5" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-xs">{item.payload.file.name}</p>
                    <p
                      className={cn(
                        "mt-0.5 flex items-center gap-1.5 text-xs",
                        item.status === "error" || item.status === "skipped"
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {item.status === "skipped" ? (
                        // The reason was in the toast or the alert above; the row keeps the size.
                        <>
                          <CircleAlert aria-hidden="true" className="size-3 shrink-0" />
                          Doesn&apos;t fit ·{" "}
                          <span className="font-mono tabular-nums">
                            {formatStorage(item.payload.file.size, "up")}
                          </span>
                        </>
                      ) : item.status !== "waiting" ? (
                        <ItemProgress
                          instant={instant}
                          item={item}
                          onRetry={() => queue.retry(item.id)}
                        />
                      ) : (
                        <span className="font-mono tabular-nums">
                          {formatStorage(item.payload.file.size, "up")}
                        </span>
                      )}
                    </p>
                  </div>
                  <Button
                    aria-label={`Remove ${item.payload.file.name}`}
                    disabled={item.status === "uploading"}
                    onClick={() => remove(item.id)}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <p aria-live="polite" className="text-xs text-muted-foreground">
              {!online && !busy
                ? "You're offline. These stay here; scan them once you're connected."
                : snapshot.pausedUntil !== null
                  ? `Paused for your plan's per-minute limit. Carrying on in ${pausedFor} s.`
                  : busy
                    ? single
                      ? "Uploading and scanning. This takes a few seconds."
                      : "Uploading two at a time. Keep this page open until every file is uploaded; scanning carries on after that."
                    : overLimit
                      ? `You have ${plural(remaining, "scan")} left ${usage ? remainingSpan(usage) : "today"}, so only the first ${remaining} will be scanned.`
                      : usage
                        ? usageNote(usage)
                        : null}
            </p>
            <Button
              className="max-sm:w-full"
              disabled={busy || count === 0 || !online || noRoom}
              onClick={read}
            >
              {busy ? (
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              ) : (
                <ScanText aria-hidden="true" />
              )}
              {busy
                ? single
                  ? "Scanning…"
                  : "Uploading…"
                : single
                  ? "Scan receipt"
                  : `Scan ${plural(count, "receipt")}`}
            </Button>
          </div>
        </Card>
      ) : null}

      {cameraOpen ? (
        <CameraSheet
          batchMax={batchMax}
          leaving={flow === "leaving"}
          onClose={() => {
            flowEvent("close");
            setRetaking(null);
          }}
          onDone={addShots}
          onFallback={() => {
            flowEvent("close");
            cameraRef.current?.click();
          }}
          onShown={() => flowEvent("cameraShown")}
          retaking={retaking !== null}
          room={retaking ? 1 : room}
        />
      ) : null}
      {reviewing.length > 0 ? (
        <ReviewSheet
          hidden={reviewHidden(flow)}
          images={reviewing}
          alsoReading={items.filter((i) => i.status !== "done").map((i) => i.payload.file.name)}
          key={reviewing.map((r) => r.id).join()}
          preparing={preparing}
          onCancel={() => setReviewing(() => [])}
          onRetake={retake}
          onShown={() => flowEvent("reviewShown")}
          onUpload={reviewed}
        />
      ) : null}
      <UploadLeaveGuard
        dropping={items.filter((i) => i.status === "waiting").length + reviewing.length}
        uploading={busy}
      />
    </div>
  );
}
