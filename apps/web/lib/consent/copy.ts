import type { ConsentFeatures } from "./state";

/**
 * Every name and sentence about analytics consent, so the card, the Cookie settings dialog,
 * /cookies and /privacy say the same thing.
 */
export const COOKIE_SETTINGS = "Cookie settings";
export const NECESSARY = "Necessary";
export const ANALYTICS = "Analytics";
export const VISIT_COUNTS = "Visit counts";
/** One switch covers whatever analytics cookies the build has. */
export const analyticsCookieName = (features: ConsentFeatures) =>
  features.googleAnalytics ? "Analytics cookies" : "Returning-visitor cookie";

// "About": the library renews its cookie while a page stays open, by as long as that page has been.
const LASTS = "up to about 6 months";
/** Without PostHog only Vercel counts visits, and it records less. */
const COUNTED = {
  short: (features: ConsentFeatures) =>
    features.postHog
      ? "pages viewed, time spent, clicks, where you came from, browser details and approximate location"
      : "pages viewed, the site you came from, browser details and country",
  full: (features: ConsentFeatures) =>
    features.postHog
      ? "pages viewed, time on page, scrolling and clicks, page speed, the site or campaign link you came from, browser and device details, and approximate location"
      : "pages viewed, the site you came from, browser and device type, and country",
};
const GOOGLE =
  "Google Analytics sets cookies (_ga) to count visits, and Google receives your IP address and browser details.";
const whenOn = (features: ConsentFeatures) =>
  features.googleAnalytics ? "Off until you accept." : "On unless you turn it off.";

const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export const cardCopy = {
  label: "Cookie question",
  /** For screen readers when the card appears: it is the last thing on the page. */
  announcement: "There is a question about cookies at the end of this page.",
  question: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? "Can we use analytics cookies, including Google Analytics, on our public pages? Analytics stays off unless you accept."
      : "Can we save an analytics cookie to tell returning visitors from new ones? Visits to our public pages are counted either way.",
  accept: "Accept",
  decline: "Decline",
};

const ALL_OFF = "Saved. Analytics is off and no cookie is set for it.";

export const savedCopy = {
  accept: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? "Saved. Analytics cookies are on."
      : `Saved. This browser keeps a returning-visitor cookie for ${LASTS}.`,
  /** With GA, declining turns visit counts off too. */
  decline: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? ALL_OFF
      : "Saved. No returning-visitor cookie is set. Visits are still counted; you can turn that off in Cookie settings.",
  rejectAll: ALL_OFF,
  choices: "Your cookie choices are saved.",
};

export const dialogCopy = {
  intro:
    "Choose what ReceiptOCR may use on its public pages. Your choice is saved in this browser for 6 months.",
  introNothingOptional:
    "ReceiptOCR uses only necessary cookies on this site. There is nothing optional to turn on or off.",
  necessary:
    "Keep you signed in, protect forms and remember this choice. The site can't work without them.",
  analytics: "Only on our public pages, never inside the app.",
  visitCounts: (features: ConsentFeatures, blockedBy: string | null) =>
    sentences(
      `Counts ${COUNTED.short(features)}.`,
      "Your IP address is not stored.",
      !blockedBy && whenOn(features),
    ),
  analyticsCookie: (features: ConsentFeatures, blockedBy: string | null) =>
    sentences(
      features.postHog &&
        `Saves a random ID in this browser so we can tell a returning visitor from a new one. Lasts ${LASTS}.`,
      features.googleAnalytics && GOOGLE,
      !blockedBy && "Off until you accept.",
    ),
  needsVisitCounts: "Turn on visit counts to use this.",
  blocked: (signal: string) =>
    `Your browser sends ${signal}, so analytics is off and no cookie is set for it.`,
  rejectAll: "Reject all",
  acceptAll: "Accept all",
  save: "Save choices",
  close: "Close",
};

/** The analytics passages of /cookies, and the short ones of /privacy. */
export const policyCopy = {
  visitCounts: (features: ConsentFeatures) =>
    sentences(
      `On our public pages we collect ${COUNTED.full(features)}.`,
      features.googleAnalytics || features.postHog
        ? `This uses no cookie unless you accept ${features.googleAnalytics ? "analytics cookies" : "the returning-visitor cookie"}, and no screen recording.`
        : "This uses no cookie and no screen recording.",
      "Your IP address is used to work out the location and is not stored.",
      whenOn(features),
    ),
  analyticsCookie: (features: ConsentFeatures) =>
    sentences(
      "A small card asks for your permission first.",
      features.postHog &&
        `If you accept, we save a random ID in this browser, with a few details of your visit such as when it began and the site you first came from, so we can tell a returning visitor from a new one. It lasts ${LASTS} and isn't linked to your account.`,
      features.googleAnalytics && `If you accept, ${GOOGLE}`,
      features.googleAnalytics
        ? "If you decline, no analytics run."
        : "If you decline, visits are still counted without it.",
    ),
  visitCountsShort: (features: ConsentFeatures) =>
    `On our public pages, never inside the app, we count ${COUNTED.short(features)}. Your IP address is not stored. ${whenOn(features)}`,
  analyticsCookieShort: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? "Optional, and set only if you accept, to tell returning visitors from new ones. They include Google Analytics."
      : "Optional, and set only if you accept, to tell returning visitors from new ones.",
  signals:
    "If your browser sends Global Privacy Control or Do Not Track, none of this runs and we don't ask.",
};
