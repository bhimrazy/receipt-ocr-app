import "server-only";
import { keepsOriginals } from "@receipt-ocr/core";
import { Effect } from "effect";
import { cache } from "react";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";
import { getActiveScope } from "./session";

/**
 * Whether the upload panel should send original photos for the active workspace. A failure reads
 * as no: it must not take the upload page down.
 */
export const getKeepsOriginals = cache(async (): Promise<boolean> => {
  const scope = await getActiveScope();
  if (!scope || scope.impersonatedBy) return false;
  try {
    return await runtime.runPromise(
      keepsOriginals(scope.organizationId).pipe(Effect.timeout("3 seconds")),
    );
  } catch (error) {
    logger.error({ event: "originals.setting_failed", unit: "log", error: errorFields(error) });
    return false;
  }
});
