import type { ConsentFeatures } from "./state";

/**
 * Every name and sentence about analytics consent, so the card, the Cookie settings dialog,
 * /cookies and /privacy say the same thing. The card and the dialog stay short; /cookies says
 * a little more.
 */
export const COOKIE_SETTINGS = "Cookie settings";
export const COOKIE_POLICY = "Cookie policy";
export const NECESSARY = "Necessary";
export const ANALYTICS = "Analytics";

const GOOGLE =
  "Google Analytics sets cookies (_ga) to count visits, and Google receives your IP address and browser details.";

const sentences = (...parts: (string | false)[]) => parts.filter(Boolean).join(" ");

export const cardCopy = {
  label: "Cookie notice",
  /** For screen readers when the card appears: it is the last thing on the page. */
  announcement: "There is a cookie notice at the end of this page.",
  text: "We use cookies to see how our site is used and make it better.",
  accept: "Accept",
  decline: "Decline",
  settings: "Settings",
};

/** After any answer. */
export const SAVED = `Saved. You can change this in ${COOKIE_SETTINGS}.`;

export const dialogCopy = {
  intro: "Necessary cookies are always on. Analytics is your choice.",
  introNothingOptional: "We only use necessary cookies, so there is nothing to turn on or off.",
  necessary: "Sign-in, security and your preferences.",
  analytics: (features: ConsentFeatures) =>
    sentences(
      "Shows us how our site is used, so we can make it better.",
      (features.postHog || features.googleAnalytics) &&
        `We use ${[features.postHog && "PostHog", features.googleAnalytics && "Google Analytics"].filter(Boolean).join(" and ")}.`,
    ),
  blocked: (signal: string) => `Your browser sends a ${signal} signal, so analytics is off.`,
  save: "Save",
  close: "Close",
};

/** The analytics passages of /cookies and /privacy. */
export const policyCopy = {
  collected: (features: ConsentFeatures) =>
    `On our public pages we ${
      features.postHog ? "use PostHog, an analytics service, to " : ""
    }collect basic information, such as pages viewed, ${
      // Without PostHog only Vercel counts visits, and it records no clicks.
      features.postHog ? "clicks, " : ""
    }browser and approximate location, to see how the site is used and make it better. Your IP address isn't stored.`,
  choice: (features: ConsentFeatures) => {
    const linked =
      features.postHog &&
      "If you create an account, visits from the same browser may be linked to it.";
    if (features.googleAnalytics) {
      return sentences("Analytics is off until you accept.", GOOGLE, linked);
    }
    return features.postHog
      ? // "About": the library renews its cookie while a page stays open, by as long as that is.
        sentences(
          "It saves a cookie, for about 6 months at a time, to recognise a return visit.",
          linked,
          "If you decline, analytics is turned off and the cookie is deleted.",
        )
      : `It uses no cookies, and you can turn it off in ${COOKIE_SETTINGS}.`;
  },
  signals:
    "If your browser sends a Global Privacy Control or Do Not Track signal, analytics stays off and we don't ask.",
};
