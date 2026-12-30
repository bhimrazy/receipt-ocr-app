import { OCR_MODELS, OCR_PROVIDERS } from "@receipt-ocr/ai/models";
import {
  backupStatus,
  DEFAULT_PLANS,
  findUser,
  loadDailyOcrCap,
  OCR_DEADLINE_MS,
  ORIGINAL_RETENTION_DAYS,
  originalsKept,
  providerAvailability,
  Settings,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import type { Metadata } from "next";
import { Badge } from "@receipt-ocr/ui/components/badge";
import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { backupsFailing, type BackupStatusSummary } from "@/components/admin/backup-status";
import { AdminPageHeader } from "@/components/admin/page-header";
import { SettingsSection } from "@/components/settings-section";
import { formatStorage } from "@receipt-ocr/core/plans";
import { formatBackupSize, formatSince } from "@/lib/backups";
import { formatDateTime } from "@/lib/format";
import { runtime } from "@/lib/runtime";
import { requireAdmin } from "@/lib/session";
import { ConnectionsCard } from "./connections-card";
import { OcrChainForm } from "./ocr-chain-form";
import { OriginalsForm } from "./originals-form";
import { PlanLimitsForm } from "./plan-limits-form";
import { UnreadableAlert } from "./unreadable-alert";
import { logPageRender } from "@/lib/page-event";

export const metadata: Metadata = { title: "Settings" };

async function savedLine(saved?: { updatedAt: Date; updatedBy: string | null }) {
  if (!saved) return "Using the defaults in code. Nothing has been saved here yet.";
  const admin = saved.updatedBy ? await runtime.runPromise(findUser(saved.updatedBy)) : null;
  const who = admin?.email ?? "a deleted admin";
  return `Last saved ${formatDateTime(saved.updatedAt)} by ${who}.`;
}

export default async function AdminSettingsPage() {
  logPageRender("/admin/settings");
  await requireAdmin();
  const [snapshot, available, cap, backups, originals] = await runtime.runPromise(
    Effect.all([
      Effect.flatMap(Settings, (settings) => settings.get),
      providerAvailability,
      loadDailyOcrCap.pipe(Effect.orElseSucceed(() => undefined)),
      backupStatus().pipe(Effect.orElseSucceed(() => null)),
      originalsKept.pipe(Effect.orElseSucceed(() => null)),
    ]),
  );
  // The offline fixture is only offered where it can run (tests, local).
  const models = OCR_MODELS.filter((m) => available[m.provider] || m.provider !== "fixture");
  const providers = OCR_PROVIDERS.filter((p) => available[p.id] || p.id !== "fixture");

  return (
    <>
      <AdminPageHeader
        description={
          <>
            Changes apply on every server within 30 seconds and are recorded in the{" "}
            <Link
              className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              href="/admin/audit?type=settings"
            >
              audit log
            </Link>
            .
          </>
        }
        title="Settings"
      />

      <SettingsSection
        description={`What each plan allows. Customers see these numbers in the app, on sign-up and in the terms. ${await savedLine(snapshot.saved.plans)}`}
        id="plan-limits"
        title="Plan limits"
      >
        <UnreadableAlert source={snapshot.unreadable.plans} what="plan limits" />
        <PlanLimitsForm
          current={snapshot.plans}
          defaults={DEFAULT_PLANS}
          unreadable={snapshot.unreadable.plans !== undefined}
        />
      </SettingsSection>

      <SettingsSection
        description={`Which AI model reads receipts. If the active model times out, is rate-limited or has a server error, the next one is tried. A receipt that is unreadable is not sent to another model. All tries share one ${OCR_DEADLINE_MS / 1000}-second limit. ${await savedLine(snapshot.saved.ocr)}`}
        id="ocr-models"
        title="OCR models"
      >
        <UnreadableAlert source={snapshot.unreadable.ocr} what="OCR models" />
        <OcrChainForm
          available={available}
          current={snapshot.ocr.chain}
          models={models}
          providers={providers}
          unreadable={snapshot.unreadable.ocr !== undefined}
        />
        <p className="mt-4 text-xs text-muted-foreground">
          API keys stay in the server environment and are never shown here. To add a provider key,
          set it in the environment and redeploy.
        </p>
      </SettingsSection>

      <SettingsSection
        description={`Keeps the full photo of a receipt that was cropped, turned or filtered, to check bad crops and run benchmarks. A daily cleanup deletes each one once it is ${ORIGINAL_RETENTION_DAYS} days old; deleting the receipt deletes it sooner. ${await savedLine(snapshot.saved.originals)}`}
        id="original-photos"
        title="Original photos"
      >
        <UnreadableAlert source={snapshot.unreadable.originals} what="original photo settings" />
        <OriginalsForm
          current={snapshot.originals.keep}
          unreadable={snapshot.unreadable.originals !== undefined}
        />
        <p className="mt-4 text-sm text-muted-foreground">
          {originals ? (
            <>
              Kept now:{" "}
              <span className="font-medium text-foreground tabular-nums">
                {originals.count.toLocaleString("en-US")}
              </span>{" "}
              {originals.count === 1 ? "original" : "originals"},{" "}
              <span className="font-medium text-foreground tabular-nums">
                {formatStorage(originals.bytes)}
              </span>
              . They don&apos;t count towards a workspace&apos;s storage.
            </>
          ) : (
            "The originals couldn't be counted."
          )}
        </p>
      </SettingsSection>

      <SettingsSection
        description="Test the AI providers, file storage and email on demand. Results are statuses only; keys are never shown."
        id="connections"
        title="Connections"
      >
        <ConnectionsCard />
      </SettingsSection>

      <SettingsSection
        description="Set in the server environment, not here."
        id="daily-cap"
        title="Service-wide daily cap"
      >
        <p className="text-sm">
          {cap === undefined ? (
            <>
              Not set. Set <code className="font-mono text-xs">OCR_DAILY_CAP</code> to limit
              provider calls across all users per UTC day.
            </>
          ) : (
            <>
              <span className="font-mono tabular-nums">{cap.toLocaleString("en-US")}</span> provider
              calls per UTC day across all users (
              <code className="font-mono text-xs">OCR_DAILY_CAP</code>
              ). See today&apos;s count on the{" "}
              <Link
                className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                href="/admin"
              >
                overview
              </Link>
              .
            </>
          )}
        </p>
      </SettingsSection>

      <SettingsSection
        badge={backups ? <BackupBadge status={backups} /> : undefined}
        description="Encrypted daily copies in a separate bucket."
        id="database-backups"
        title="Database backups"
      >
        {backups ? (
          <BackupSummary now={new Date()} status={backups} />
        ) : (
          <p className="text-sm text-muted-foreground">
            The backup status couldn&apos;t be loaded.
          </p>
        )}
        <Link
          className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-4`}
          href="/admin/settings/backups"
        >
          Open Database backups
          <ArrowRight aria-hidden="true" />
        </Link>
      </SettingsSection>
    </>
  );
}

function BackupBadge({ status }: { status: BackupStatusSummary }) {
  if (!status.configured) return <Badge variant="secondary">Not set up</Badge>;
  if (backupsFailing(status)) return <Badge variant="warning">Failing</Badge>;
  return status.settings.scheduleEnabled ? (
    <Badge variant="success">On</Badge>
  ) : (
    <Badge variant="secondary">Off</Badge>
  );
}

function BackupSummary({ status, now }: { status: BackupStatusSummary; now: Date }) {
  const good = status.newestGood;
  if (!status.configured) {
    return (
      <p className="text-sm">
        Not set up on this server. The setup steps are on the Database backups page.
      </p>
    );
  }
  if (backupsFailing(status)) {
    return (
      <p className="text-sm text-warning">
        {good?.finishedAt
          ? `No good backup since ${formatSince(good.finishedAt, now)}.`
          : "No good backup yet."}
      </p>
    );
  }
  const lastGood = good?.finishedAt
    ? `Last good backup ${formatDateTime(good.finishedAt)} (${formatBackupSize(good.encryptedBytes)}). Restore check passed.`
    : "No backups yet.";
  return (
    <p className="text-sm">
      {status.settings.scheduleEnabled ? lastGood : `Scheduled backups are off. ${lastGood}`}
    </p>
  );
}
