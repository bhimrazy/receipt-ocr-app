import type { ConsentFeatures } from "./state";

/**
 * Every name and sentence about analytics consent, so the card, the Cookie settings dialog,
 * /cookies and /privacy say the same thing. The card and the dialog stay general; /cookies has
 * the detail.
 */
export const COOKIE_SETTINGS = "Cookie settings";
export const NECESSARY = "Necessary";
export const ANALYTICS = "Analytics";
export const VISIT_STATISTICS = "Visit statistics";
export const ANALYTICS_COOKIES = "Analytics cookies";

const GOOGLE =
  "Google Analytics sets cookies (_ga) to count visits, and Google receives your IP address and browser details.";
const whenOn = (features: ConsentFeatures) =>
  features.googleAnalytics
    ? "This is off until you accept analytics cookies."
    : `You can turn this off in ${COOKIE_SETTINGS}.`;

const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export const cardCopy = {
  label: "Cookie notice",
  /** For screen readers when the card appears: it is the last thing on the page. */
  announcement: "There is a cookie notice at the end of this page.",
  text: "We use cookies to keep this site working and, if you agree, to understand how it's used so we can improve it.",
  accept: "Accept",
  decline: "Decline",
};

/** After any answer. */
export const SAVED = `Your choice is saved. You can change it any time in ${COOKIE_SETTINGS}.`;

export const dialogCopy = {
  intro: "Choose which cookies and analytics we can use. You can change this at any time.",
  introNothingOptional: "We only use necessary cookies, so there is nothing to turn on or off.",
  necessary: "Needed for the site to work, such as keeping you signed in and protecting forms.",
  analytics: "Helps us understand how our public pages are used, so we can improve them.",
  visitStatistics:
    "Basic information such as pages viewed, browser and approximate location. Works without cookies.",
  analyticsCookies: (features: ConsentFeatures) =>
    sentences(
      "Optional cookies that help us understand how people use the site over time.",
      features.googleAnalytics && "They include Google Analytics.",
    ),
  needsVisitStatistics: "Turn on visit statistics to use this.",
  blocked: (signal: string) => `Your browser sends a ${signal} signal, so analytics is off.`,
  rejectAll: "Reject all",
  acceptAll: "Accept all",
  save: "Save choices",
  close: "Close",
};

/** The analytics passages of /cookies, and the short ones of /privacy. */
export const policyCopy = {
  visitStatistics: (features: ConsentFeatures) =>
    sentences(
      // Without PostHog only Vercel counts visits, and it records less.
      features.postHog
        ? "On our public pages we collect basic information about visits: pages viewed, time on page, scrolling and clicks, page speed, the site or campaign link you came from, browser and device details, and approximate location."
        : "On our public pages we collect basic information about visits: pages viewed, the site you came from, browser and device type, and country.",
      features.googleAnalytics || features.postHog
        ? "It uses no cookies unless you accept analytics cookies, and we never record your screen."
        : "It uses no cookies, and we never record your screen.",
      "Your IP address is used to estimate your location and isn't stored.",
      whenOn(features),
    ),
  analyticsCookies: (features: ConsentFeatures) =>
    sentences(
      "Optional, and off until you accept.",
      // "About": the library renews its cookie while a page stays open, by as long as that is.
      features.postHog &&
        "They keep a random ID and a few details of your visit in this browser for up to about 6 months, so we can understand how people use the site over time, including return visits. They aren't linked to your account.",
      features.googleAnalytics && GOOGLE,
      features.googleAnalytics
        ? "If you decline, no analytics run."
        : "If you decline, visit statistics carry on without them.",
    ),
  visitStatisticsShort: (features: ConsentFeatures) =>
    `On our public pages we collect basic information, such as pages viewed, browser and approximate location, to understand how the site is used. Your IP address isn't stored. ${whenOn(features)}`,
  analyticsCookiesShort: (features: ConsentFeatures) =>
    sentences(
      "Optional, and off until you accept. They help us understand how people use the site over time.",
      features.googleAnalytics && "They include Google Analytics.",
    ),
  signals:
    "If your browser sends a Global Privacy Control or Do Not Track signal, analytics stays off and we don't ask.",
};
