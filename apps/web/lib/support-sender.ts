import "server-only";
import { annotateCaller } from "./http";
import { errorFields, logger, type WideEvent } from "./log";
import { getActiveScope, getSession } from "./session";

type SupportSender = {
  sender: { userId: string; organizationId: string } | null;
  impersonatedBy?: string | null;
};

/**
 * The signed-in sender of a support message and their active workspace, or null for a visitor.
 * A failed session lookup also gives null: the message is still stored, just not linked.
 * `impersonatedBy` is set when an admin is signed in as someone, with or without a workspace.
 */
export async function supportSender(
  event: WideEvent,
): Promise<SupportSender> {
  try {
    const session = await getSession();
    const scope = session && (await getActiveScope(session));
    annotateCaller(event, { session, scope });
    return {
      sender: scope && { userId: scope.userId, organizationId: scope.organizationId },
      impersonatedBy: session?.session.impersonatedBy,
    };
  } catch (error) {
    logger.error({ event: "contact.sender_lookup_failed", unit: "log", error: errorFields(error) });
    return { sender: null };
  }
}
