import type { ConsentFeatures } from "./state";

/**
 * Every name and sentence about analytics consent, so the card, the Cookie settings dialog,
 * /cookies and /privacy say the same thing.
 */
export const COOKIE_SETTINGS = "Cookie settings";
export const NECESSARY = "Necessary";
export const ANALYTICS = "Analytics";
export const VISIT_COUNTS = "Cookie-free visit counts";
/** One switch covers whatever analytics cookies the build has. */
export const analyticsCookieName = (features: ConsentFeatures) =>
  features.googleAnalytics ? "Analytics cookies" : "Returning-visitor cookie";

const COUNTED =
  "pages viewed, clicks, the site or campaign link you came from, browser details and approximate location";
const IP = "Your IP address is used to work out the location and is not stored.";
const GOOGLE =
  "Google Analytics sets cookies (_ga) to count visits, and Google receives your IP address and browser details.";

const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export const cardCopy = {
  label: "Cookie question",
  /** For screen readers when the card appears: it is the last thing on the page. */
  announcement: "There is a question about cookies at the end of this page.",
  question: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? "Can we use analytics cookies, including Google Analytics, on our public pages? Analytics stays off unless you accept."
      : "Can we save a cookie to recognise this browser when you come back? Visits to our public pages are counted without cookies either way.",
  accept: "Accept",
  decline: "Decline",
};

const ALL_OFF = "Saved. Analytics is off and no analytics cookie is set.";

export const savedCopy = {
  accept: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? "Saved. Analytics cookies are on."
      : "Saved. This browser keeps a returning-visitor cookie for up to 6 months.",
  /** With GA, declining turns visit counts off too. */
  decline: (features: ConsentFeatures) =>
    features.googleAnalytics
      ? ALL_OFF
      : "Saved. No analytics cookie set. You can change this in Cookie settings.",
  rejectAll: ALL_OFF,
  choices: "Saved.",
};

export const dialogCopy = {
  intro:
    "Choose what ReceiptOCR may use on its public pages. Your choice is saved on this device for 6 months.",
  introNothingOptional:
    "ReceiptOCR uses only necessary cookies on this site. There is nothing optional to turn on or off.",
  necessary:
    "Keep you signed in, protect forms and remember this choice. The site can't work without them.",
  analytics: "Only on our public pages, never inside the app.",
  visitCounts: (features: ConsentFeatures) =>
    sentences(
      `Counts visits without cookies: ${COUNTED}.`,
      IP,
      features.googleAnalytics ? "Off until you accept." : "On unless you turn it off.",
    ),
  analyticsCookie: (features: ConsentFeatures) =>
    sentences(
      features.postHog &&
        "Saves a random ID in this browser so we can tell a returning visitor from a new one. Lasts up to 6 months.",
      features.googleAnalytics && GOOGLE,
      "Off until you accept.",
    ),
  needsVisitCounts: "Needs visit counts",
  blocked: (signal: string) =>
    `Your browser sends ${signal}, so analytics is off and no analytics cookie is set.`,
  rejectAll: "Reject all",
  acceptAll: "Accept all",
  save: "Save choices",
  close: "Close",
};

/** The analytics passages of /cookies and /privacy. */
export const policyCopy = {
  visitCounts: (features: ConsentFeatures) =>
    sentences(
      `${VISIT_COUNTS}: on our public pages we count ${COUNTED}.`,
      "This uses no cookies and no screen recording.",
      IP,
      features.googleAnalytics ? "Off until you accept." : "On unless you turn it off.",
    ),
  analyticsCookie: (features: ConsentFeatures) =>
    sentences(
      `${analyticsCookieName(features)}: a small card asks for your permission first.`,
      features.postHog &&
        "If you accept, we save a random ID in this browser, with a few details of your visit such as when it began and the site you first came from, so we can tell a returning visitor from a new one. It lasts at most 6 months and isn't linked to your account.",
      features.googleAnalytics && `If you accept, ${GOOGLE}`,
      features.googleAnalytics
        ? "If you decline, no analytics run."
        : "If you decline, visits are still counted without it.",
    ),
  signals:
    "If your browser sends Global Privacy Control or Do Not Track, none of this runs and we don't ask.",
};
