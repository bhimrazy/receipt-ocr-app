import { RECEIPT_TO_CSV_PATH } from "@/lib/receipt-to-csv/enabled";

/**
 * Pages where browser Sentry must not run: the on-device receipt-to-CSV page, where an error's
 * message or breadcrumbs could carry receipt text and the page promises that no request carries
 * the photo, its text or its results.
 */
export const browserSentryOff = (pathname: string) =>
  pathname === RECEIPT_TO_CSV_PATH || pathname.startsWith(`${RECEIPT_TO_CSV_PATH}/`);
