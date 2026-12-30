import "server-only";
import { domainToASCII } from "node:url";
import { APIError } from "better-auth/api";
import { THROWAWAY_EMAIL } from "./auth-errors";
import { errorFields, logger } from "./log";

/**
 * Services that forward to a person's real inbox. Never refused, even if a refresh lists one:
 * hiding an address from us is not the same as throwing it away. Each name is one the service
 * documents, or (marked) one its own mail servers answer for.
 */
export const RELAY_DOMAINS = [
  // Apple Hide My Email: support.apple.com/en-us/105078, developer.apple.com/news/?id=1ptvdtcm
  "privaterelay.appleid.com",
  "private.icloud.com",
  "icloud.com",
  // Firefox Relay, now and before 2022: relay.firefox.com/faq
  "mozmail.com",
  "relay.firefox.com",
  // DuckDuckGo Email Protection: duckduckgo.com/duckduckgo-help-pages/email-protection
  "duck.com",
  // SimpleLogin: simplelogin.io/faq, simplelogin.io/docs/subdomain/new
  "aleeas.com",
  "simplelogin.co",
  // SimpleLogin, by its mail servers (mx1.simplelogin.co)
  "simplelogin.com",
  "simplelogin.fr",
  "slmail.me",
  "slmails.com",
  "silomails.com",
  "8alias.com",
  "8shield.net",
  "dralias.com",
  // Proton Pass: proton.me/blog/benefits-of-email-aliases; the rest by the same mail servers
  "passmail.net",
  "passmail.com",
  "passinbox.com",
  "passfwd.com",
  // addy.io: addy.io/faq
  "anonaddy.com",
  "anonaddy.me",
  // IronVest (was Blur): ironvest-kb.instantdocsbase.com, "Troubleshooting Masked Email Forwarding"
  "opayq.com",
];

const relays: ReadonlySet<string> = new Set(RELAY_DOMAINS);

/** Read on the first check, not with lib/auth.ts, which nearly every route loads. */
let listed: Promise<ReadonlySet<string>> | undefined;
const loadListed = () =>
  (listed ??= import("./throwaway-domains.json")
    .then(({ default: list }) => new Set(list.domains))
    .catch((error: unknown) => {
      listed = undefined;
      throw error;
    }));

const MAX_DOMAIN_LENGTH = 253;

/** `a.b.example` as itself, `b.example` and `example`, in the form the list uses. */
function domainAndParents(email: string): string[] {
  const domain = email.slice(email.lastIndexOf("@") + 1).trim();
  // Better Auth hasn't validated the address yet. Ignore names longer than a domain can be.
  if (domain.length > MAX_DOMAIN_LENGTH) return [];
  // "" for a name it can't convert, which the sign-up may still accept.
  const ascii = domainToASCII(domain) || domain.toLowerCase();
  const labels = ascii.split(".").filter(Boolean);
  return labels.map((_, i) => labels.slice(i).join("."));
}

export async function isThrowawayEmail(
  email: string,
  list?: ReadonlySet<string>,
): Promise<boolean> {
  const names = domainAndParents(email);
  if (names.length === 0 || names.some((name) => relays.has(name))) return false;
  const domains = list ?? (await loadListed());
  return names.some((name) => domains.has(name));
}

/**
 * For `hooks.before`, ahead of any account lookup, so the answer depends on the domain alone and
 * says nothing about who has an account. Anything but a string is left to the endpoint to refuse.
 * If the list can't be read the address goes through: this check must never be why sign-ups stop.
 */
export async function refuseThrowawayEmail(
  email: unknown,
  kind: "sign-up" | "email-change",
): Promise<void> {
  if (typeof email !== "string") return;
  const refused = await isThrowawayEmail(email).catch((error: unknown) => {
    logger.error({
      event: "auth.throwaway_list_failed",
      unit: "log",
      kind,
      error: errorFields(error),
    });
    return false;
  });
  if (!refused) return;
  logger.info({ event: "auth.throwaway_email_refused", unit: "log", kind });
  throw new APIError("BAD_REQUEST", THROWAWAY_EMAIL);
}
