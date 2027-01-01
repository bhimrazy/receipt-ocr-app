import { Layer } from "effect";
import { BackupBucket } from "./backups/bucket";
import { BackupDispatcher } from "./backups/dispatch";
import { Billing } from "./billing/service";
import { ContactReplyMailer } from "./jobs/kinds/contact-reply";
import { SupportNotifyMailer } from "./jobs/kinds/support-notify";
import { WelcomeMailer } from "./jobs/kinds/welcome-email";
import { JobQueue } from "./jobs/queue";
import { NewsletterGateway } from "./newsletter";
import { EnvConfigLive } from "./config";
import { ReceiptRepo } from "./repository";
import { Ocr } from "./ocr";
import { Db, Storage } from "./services";
import { Settings } from "./settings";
import { WideEventLoggerLive } from "./telemetry/logger";

export { RECEIPT_CATEGORIES, type ReceiptCategory } from "@receipt-ocr/ai/categories";
export * from "./account-security";
export * from "./account-takeover";
export * from "./email-change";
export * from "./analytics/index";
export * from "./backups/index";
export * from "./billing/index";
export * from "./config";
export * from "./connections";
export * from "./errors";
export * from "./files";
export * from "./free-allowance";
export * from "./groups";
export * from "./health";
export * from "./impersonation";
export * from "./invitations";
export * from "./jobs";
export * from "./newsletter";
export * from "./ocr";
export * from "./ocr-health";
export * from "./originals";
export * from "./pipeline";
export * from "./quota";
export * from "./receipt-fields";
export * from "./receipt-patch";
export * from "./repository";
export * from "./review-reasons";
export * from "./services";
export * from "./settings";
export * from "./support";
export * from "./step-up/index";
export * from "./telemetry";
export * from "./usage";
export * from "./plans";
export * from "./workspace";
export * from "./workspace-name";

/** Everything the web app (and a future worker) needs; build it once into a ManagedRuntime. */
export const makeAppLayer = (
  mailers: Layer.Layer<
    WelcomeMailer | ContactReplyMailer | SupportNotifyMailer | NewsletterGateway
  >,
) =>
  Layer.mergeAll(
    ReceiptRepo.Live,
    Storage.Live,
    Ocr.Live,
    JobQueue.Live,
    Billing.Live,
    BackupBucket.Live,
    BackupDispatcher.Live,
    WideEventLoggerLive,
    mailers,
  ).pipe(
    Layer.provideMerge(Settings.Live),
    Layer.provideMerge(Db.Live),
    Layer.provideMerge(EnvConfigLive),
  );

/** For tests only: mailers that send nothing; the web app passes the real ones to `makeAppLayer`. */
export const AppLayer = makeAppLayer(
  Layer.mergeAll(
    WelcomeMailer.Disabled,
    ContactReplyMailer.Disabled,
    SupportNotifyMailer.Disabled,
    NewsletterGateway.Disabled,
  ),
);

export type AppServices = Layer.Success<typeof AppLayer>;
export * from "./admin";
export * from "./audit";
export * from "./admin-queries";
export * from "./admin-ops";
export { isUuidV4 } from "./ids";
