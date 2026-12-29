import "server-only";
import { headers } from "next/headers";
import type { ActiveScope } from "../session";
import { noteCaller } from "./analytics";

/**
 * `noteCaller` for server actions, which have no request event: call it before `track()`, and
 * only once the caller is known not to be an admin impersonating someone. Never throws.
 */
export async function noteActionCaller(scope: ActiveScope): Promise<void> {
  try {
    noteCaller(scope, await headers());
  } catch {
    // Analytics never fails the action it describes.
  }
}
