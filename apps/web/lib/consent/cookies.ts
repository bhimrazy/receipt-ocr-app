/**
 * Every cookie and browser storage key the app sets or causes to be set. cookies.test.ts fails when
 * the code sets a name missing here. /cookies only sums them up by purpose: check that its summary
 * still holds when adding one.
 * Better Auth uses its default "better-auth" prefix; over HTTPS it adds "__Secure-" in front.
 * Not listed because this config never sets them: session_data and account_data (cookie cache
 * off) and dont_remember (sign-in never passes rememberMe: false).
 */

type StorageCategory = "necessary" | "analytics" | "marketing";

type StorageEntry = {
  /** Exact name; `*` stands for a part that varies. */
  name: string;
  kind: "cookie" | "localStorage" | "sessionStorage" | "cache";
  setBy: "ReceiptOCR" | "Cloudflare" | "Google" | "PostHog";
  category: StorageCategory;
  purpose: string;
  duration: string;
  /** E.g. the HTTPS prefix. */
  note?: string;
};

const secureNote = "Named __Secure-… on HTTPS.";

export const storageEntries: StorageEntry[] = [
  {
    name: "better-auth.session_token",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "Keeps you signed in. Not readable by page scripts.",
    duration: "7 days, renewed daily while you use the app",
    note: secureNote,
  },
  {
    name: "better-auth.state",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Protects Google and GitHub sign-in from forged requests by checking that the reply matches the request you started.",
    duration: "5 minutes",
    note: secureNote,
  },
  {
    name: "better-auth.two_factor",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Only if you use two-step sign-in: links the code step to the password you just entered. Signed, and holds no password or code.",
    duration: "10 minutes, or until you enter the code",
    note: secureNote,
  },
  {
    name: "better-auth.better-auth-passkey",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "While you sign in with or add a passkey: ties your device's answer to the challenge we sent. Signed, holds no key.",
    duration: "5 minutes",
    note: secureNote,
  },
  {
    name: "better-auth.trust_device",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      'Only if you tick "Trust this device" at the code step: lets this browser skip the code. Turning two-step sign-in off, or an administrator reset, cancels it on every device.',
    duration: "30 days, renewed each time you sign in with it",
    note: secureNote,
  },
  {
    name: "better-auth.admin_session",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Only for ReceiptOCR administrators handling a support request: holds the administrator's own session while they view an account.",
    duration: "Until the administrator stops, at most 7 days",
    note: secureNote,
  },
  {
    name: "__Host-signup-proof",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Set when you sign up with an email: lets the confirmation link sign you in on the browser you signed up with. Not readable by page scripts.",
    duration: "24 hours, or until you confirm",
  },
  {
    name: "__Host-email-change",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Set when you open a link to change your email: keeps the change until you confirm it, through signing in. Not readable by page scripts.",
    duration: "1 hour, or until you confirm",
  },
  {
    name: "__Host-device-accounts",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Counts the accounts used on this browser, to help prevent misuse. Not readable by page scripts.",
    duration: "400 days, renewed when you sign in",
  },
  {
    name: "signed_in_hint",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      'Lets the home page show "Open the app" instead of "Sign in". It holds only the value 1, never who you are.',
    duration: "30 days",
  },
  {
    name: "receiptocr_security_prompt",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers that you closed the one-time reminder to add a passkey or authenticator app. It holds your account id.",
    duration: "400 days",
  },
  {
    name: "receiptocr.upgrade",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Only for workspace owners on the Free plan: remembers when you chose Not now on an offer to upgrade to Pro, and until when to keep it hidden. It holds only those dates, never who you are. Not readable by page scripts.",
    duration: "400 days",
  },
  {
    name: "tz",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      'Remembers your browser\'s time zone so the signed-in app shows your data correctly, such as the right "today". It holds only the zone name and is sent nowhere but this app.',
    duration:
      "Up to 30 days; rewritten when your zone changes. Safari keeps cookies set by page scripts for 7 days at most.",
  },
  {
    name: "consent",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "Remembers your cookie settings, the policy version you answered and when.",
    duration: "6 months",
  },
  {
    name: "cf_clearance, cf_chl_*",
    kind: "cookie",
    setBy: "Cloudflare",
    category: "necessary",
    purpose:
      "Cloudflare Turnstile, the bot check on sign-up, sign-in, password reset and the contact form. Set inside Cloudflare's check frame on challenges.cloudflare.com, not on our domain.",
    duration: "Set by Cloudflare",
  },
  {
    name: "receiptocr.install",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers when you closed an offer to install the app, how often the home page showed it, and whether you installed it, so it isn't shown again too soon.",
    duration: "Until you clear site data",
  },
  {
    name: "receiptocr.corner-model",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Notes that the camera's receipt outline is starting, so a device where it fails uses a simpler one instead.",
    duration: "Until the outline has started; after a failure, until it is tried again",
  },
  {
    name: "has_account",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers that someone has signed in on this browser, so opening the installed app signed out shows sign-in rather than sign-up. It holds only the value 1. Not readable by page scripts.",
    duration: "1 year",
  },
  {
    name: "display_mode",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Set only while you use the installed app: tells us a sign-up came from the app rather than a browser tab. It holds only the word standalone.",
    duration: "30 minutes",
  },
  {
    name: "theme",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers the theme you chose (Light or Dark) on this device. Not set while you use System, which follows your device.",
    duration: "Until you clear site data or choose System",
  },
  {
    name: "receiptocr:security-nudge-dismissed",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers when you closed the two-step sign-in reminder, so it stays away for 30 days.",
    duration: "Until you clear site data",
  },
  {
    name: "receiptocr:excel-tip-shown",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Notes that you have seen the tip on opening an exported CSV in Excel, so it is shown only once. It holds only the value 1.",
    duration: "Until you clear site data",
  },
  {
    name: "support-nudge-until",
    kind: "localStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Remembers when the short help message beside the support button may show again: a day after it was shown, or 7 days after you closed it or opened the support form. It holds only that time.",
    duration: "Until you clear site data",
  },
  {
    name: "support-nudge-shown",
    kind: "sessionStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Notes that you have seen that help message or opened the support form in this tab, so the message doesn't show again during your visit.",
    duration: "Until you close the tab",
  },
  {
    name: "receipt-ocr.capture.filter",
    kind: "sessionStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "Remembers the photo filter you last chose when reviewing a photo before upload.",
    duration: "Until you close the tab",
  },
  {
    name: "receipt-ocr.capture.size",
    kind: "sessionStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "Remembers the upload size you last chose when reviewing photos before upload.",
    duration: "Until you close the tab",
  },
  {
    name: "receipt-ocr.capture.zoom-hint",
    kind: "sessionStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "Notes that you have used zoom in the full-size photo view, so its tip shows once.",
    duration: "Until you close the tab",
  },
  {
    name: "receiptocr.navigated",
    kind: "sessionStorage",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Notes that you moved between pages in this tab, so Back in the installed app returns to the previous page instead of Settings.",
    duration: "Until you close the tab",
  },
  {
    name: "receiptocr-static-v*",
    kind: "cache",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose: "The installed app's offline page and icons. Never your receipts or account data.",
    duration: "Replaced with each new version of the app",
  },
  {
    name: "receiptocr-models-v*",
    kind: "cache",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "The on-device models that find the receipt in the camera and read text in the browser, so they download once. Never your receipts or account data.",
    duration: "Until the app moves to a newer model",
  },
  {
    name: "receiptocr-shared",
    kind: "cache",
    setBy: "ReceiptOCR",
    category: "necessary",
    purpose:
      "Holds files you share to the installed app from another Android app until the upload screen picks them up.",
    duration: "Removed once picked up",
  },
  {
    name: "ph_*_posthog, ph_*_posthog_cpm",
    kind: "cookie",
    setBy: "PostHog",
    category: "analytics",
    purpose:
      "Analytics cookie: a random ID, with when your current visit began and the page and site you first came from.",
    duration: "About 6 months, or until you decline",
  },
  {
    name: "ph_*_posthog",
    kind: "localStorage",
    setBy: "PostHog",
    category: "analytics",
    purpose: "The same random ID and visit details, kept with the analytics cookie.",
    duration: "Until you decline",
  },
  {
    name: "ph_*_posthog, ph_*_session_registered_properties, ph_*_window_id, ph_*_primary_window_exists",
    kind: "sessionStorage",
    setBy: "PostHog",
    category: "analytics",
    purpose: "Kept with the analytics cookie, to tell this browser tab from your other ones.",
    duration: "Until you close the tab",
  },
  {
    name: "visits_linked",
    kind: "cookie",
    setBy: "ReceiptOCR",
    category: "analytics",
    purpose:
      "Set when you create an account, so later visits from this browser are counted separately.",
    duration: "About 6 months, or until your next visit to a public page or you decline",
  },
  {
    name: "_ga",
    kind: "cookie",
    setBy: "Google",
    category: "analytics",
    purpose:
      "Google Analytics: a random id that tells repeat visits apart. Set only after you accept analytics cookies.",
    duration: "2 years",
  },
  {
    name: "_ga_*",
    kind: "cookie",
    setBy: "Google",
    category: "analytics",
    purpose: "Google Analytics: keeps the state of your current visit.",
    duration: "2 years",
  },
];

/** Matches a name found in code (where `*` stands for a runtime part) against an entry. */
export function entryCovers(entry: StorageEntry, name: string): boolean {
  return entry.name.split(", ").some((pattern) => {
    const [start, ...rest] = pattern.split("*");
    const end = rest.at(-1) ?? "";
    if (rest.length === 0) return pattern === name;
    return name.length >= pattern.length - 1 && name.startsWith(start!) && name.endsWith(end);
  });
}
