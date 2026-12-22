import { jsonError } from "./http";

export const READ_ONLY_MESSAGE = "You can't do this while signed in as another user.";

/**
 * An admin signed in as a customer may look but not change anything (owner decision,
 * 2026-12-22): every write route answers 403, exports included. Reads stay open.
 */
export function readOnlyRefusal(
  caller: { impersonatedBy?: string | null } | null | undefined,
): Response | null {
  return caller?.impersonatedBy ? jsonError(403, READ_ONLY_MESSAGE) : null;
}
