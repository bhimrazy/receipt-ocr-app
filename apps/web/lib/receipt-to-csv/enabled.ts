/**
 * The signed-out `/receipt-to-csv` page and every link to it (sitemap, llms.txt, landing hero and
 * FAQ, footer) sit behind `RECEIPT_TO_CSV_PAGE`. `1` turns it on and `0` off anywhere; unset, it is
 * on in `next dev` and off everywhere else (a production build, unit tests), so launch is an
 * environment change. It is read
 * on the server when a page renders; the pages that show it are static, so a change needs a new
 * build (a redeploy on Vercel).
 */
export function receiptToCsvEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const flag = env.RECEIPT_TO_CSV_PAGE?.trim();
  if (flag === "1") return true;
  if (flag === "0") return false;
  return env.NODE_ENV === "development";
}

export const RECEIPT_TO_CSV_PATH = "/receipt-to-csv";
