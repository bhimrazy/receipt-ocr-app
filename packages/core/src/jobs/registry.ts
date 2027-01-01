import type { JobRegistry } from "./definition";
import { backupCheck } from "./kinds/backup-check";
import { billingApply } from "./kinds/billing-apply";
import { billingCustomerEmail } from "./kinds/billing-customer-email";
import { billingRefundCheck } from "./kinds/billing-refund-check";
import { contactReply } from "./kinds/contact-reply";
import { maintenancePurge } from "./kinds/maintenance-purge";
import { newsletterOptIn } from "./kinds/newsletter-opt-in";
import { ocrAlert } from "./kinds/ocr-alert";
import { ocrModelCheck } from "./kinds/ocr-model-check";
import { receiptExtract } from "./kinds/receipt-extract";
import { receiptFileSizeBackfill } from "./kinds/receipt-file-size-backfill";
import { receiptRecheck } from "./kinds/receipt-recheck";
import { storageDelete } from "./kinds/storage-delete";
import { storageOrphanSweep } from "./kinds/storage-orphan-sweep";
import { supportNotify } from "./kinds/support-notify";
import { welcomeEmail } from "./kinds/welcome-email";

type Requirements<D> = D extends { run: (...args: never[]) => infer E }
  ? E extends import("effect").Effect.Effect<unknown, unknown, infer R>
    ? R
    : never
  : never;

/** Every job kind the app runs, by kind. Workers and drains run these. */
export const JOB_REGISTRY: JobRegistry<
  Requirements<
    | typeof receiptExtract
    | typeof welcomeEmail
    | typeof contactReply
    | typeof newsletterOptIn
    | typeof billingApply
    | typeof billingCustomerEmail
    | typeof billingRefundCheck
    | typeof storageDelete
    | typeof supportNotify
    | typeof maintenancePurge
    | typeof storageOrphanSweep
    | typeof receiptRecheck
    | typeof receiptFileSizeBackfill
    | typeof backupCheck
    | typeof ocrModelCheck
    | typeof ocrAlert
  >
> = {
  [receiptExtract.kind]: receiptExtract,
  [welcomeEmail.kind]: welcomeEmail,
  [contactReply.kind]: contactReply,
  [newsletterOptIn.kind]: newsletterOptIn,
  [billingApply.kind]: billingApply,
  [billingCustomerEmail.kind]: billingCustomerEmail,
  [billingRefundCheck.kind]: billingRefundCheck,
  [storageDelete.kind]: storageDelete,
  [supportNotify.kind]: supportNotify,
  [maintenancePurge.kind]: maintenancePurge,
  [storageOrphanSweep.kind]: storageOrphanSweep,
  [receiptRecheck.kind]: receiptRecheck,
  [receiptFileSizeBackfill.kind]: receiptFileSizeBackfill,
  [backupCheck.kind]: backupCheck,
  [ocrModelCheck.kind]: ocrModelCheck,
  [ocrAlert.kind]: ocrAlert,
};
