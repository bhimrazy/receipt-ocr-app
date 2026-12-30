/**
 * Dev-only template sources. Every message follows one format (docs/architecture/email.md): logo
 * and wordmark, one heading, a short body, at most one primary action with its expiry and a short
 * fallback link, a "wasn't you?" note where it matters, and a footer saying why the mail came and
 * where replies go. Values arrive as strings: `{{slot}}` placeholders when generating, real values
 * in the golden tests. Preheaders are fixed text.
 */
import type { ReactElement } from "react";
import {
  Action,
  BRAND,
  Code,
  InlineLink,
  Layout,
  Note,
  P,
  plainText,
  Steps,
  Strong,
  type Shared,
} from "./layout";

type Values = Record<string, string>;

export interface EmailDefinition {
  /** Slots this template uses beyond the shared ones (appOrigin, appHost, supportEmail). */
  slots: readonly string[];
  render(v: Values, shared: Shared): { html: ReactElement; text: string };
}

/** "contact us at <support>" or the in-app fallback, for security notices. */
function contact(shared: Shared) {
  return shared.supportEmail
    ? {
        html: (
          <>
            contact us at{" "}
            <InlineLink href={`mailto:${shared.supportEmail}`}>{shared.supportEmail}</InlineLink>
          </>
        ),
        text: `contact us at ${shared.supportEmail}`,
      }
    : {
        html: <>contact us from the support button in the app</>,
        text: "contact us from the support button in the app",
      };
}

/** The confirmation link for a new address on an existing account (an email change). */
const verification: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry"],
  render(v, shared) {
    const heading = "Confirm your new email address";
    const body = `Someone with a ${BRAND} account asked to change its email to this address. If that was you, confirm below. If you're asked to sign in, use your current address, not this one.`;
    const expiry = `This link expires in ${v.expiry}.`;
    const note =
      "Didn't ask for this? Ignore this email. Nothing changes unless someone signs in to that account and confirms.";
    const reason = `You're receiving this because this address was entered as the new email of a ${BRAND} account.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader={`Confirm this address for an existing ${BRAND} account.`}
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Confirm new address" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Confirm new address", url: v.url, expiry },
        note,
        reason,
      }),
    };
  },
};

const signUpConfirmation: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry"],
  render(v, shared) {
    const heading = "Confirm your email address";
    const body =
      "Open this link in the browser where you signed up. On another device, you'll choose a password first.";
    const expiry = `This link expires in ${v.expiry}.`;
    const note =
      "Didn't sign up? Ignore this email. The account can't be used until someone confirms it from this inbox.";
    const reason = `You're receiving this because this address was used to create a ${BRAND} account.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="One step left to finish creating your account."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Confirm email address" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Confirm email address", url: v.url, expiry },
        note,
        reason,
      }),
    };
  },
};

const accountExists: EmailDefinition = {
  slots: ["url", "urlLabel"],
  render(v, shared) {
    const heading = "You already have an account";
    const body =
      "Someone, probably you, tried to create an account with this address. Nothing changed. Sign in the way you did before.";
    const note =
      'Never set a password, or forgot it? Choose "Forgot your password?" on the sign-in page. If this wasn\'t you, ignore this email.';
    const reason = `You're receiving this because this address was used to sign up for ${BRAND}.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader={`This address already has a ${BRAND} account.`}
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Sign in" url={v.url} urlLabel={v.urlLabel} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Sign in", url: v.url },
        note,
        reason,
      }),
    };
  },
};

const passwordReset: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry"],
  render(v, shared) {
    const heading = "Reset your password";
    const body = `We got a request to reset the password for your ${BRAND} account. Choose a new one with the button below.`;
    const expiry = `This link expires in ${v.expiry}. Resetting signs you out on every device.`;
    const note =
      "Didn't ask for this? Ignore this email. Your password won't change unless this link is used.";
    const reason = "You're receiving this because a password reset was requested for this address.";
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Use this link to choose a new password."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Choose a new password" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Choose a new password", url: v.url, expiry },
        note,
        reason,
      }),
    };
  },
};

const invitation: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry", "organizationName", "inviterEmail"],
  render(v, shared) {
    const heading = "You're invited to a workspace";
    const expiry = `This invitation expires in ${v.expiry}. Sign in or create an account with this email address, then accept it.`;
    const note = "Not expecting this? Ignore this email. You won't join unless you accept.";
    const reason = `You're receiving this because a ${BRAND} workspace member invited this address.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Accept the invitation to share receipts in this workspace."
          heading={heading}
          reason={reason}
        >
          <P>
            <Strong>{v.inviterEmail}</Strong> invited you to join the{" "}
            <Strong>{v.organizationName}</Strong> workspace on {BRAND}, where you can upload and
            review receipts together.
          </P>
          <Action label="Accept invitation" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [
          `${v.inviterEmail} invited you to join the ${v.organizationName} workspace on ${BRAND}, where you can upload and review receipts together.`,
        ],
        action: { label: "Accept invitation", url: v.url, expiry },
        note,
        reason,
      }),
    };
  },
};

/** A contact-form message to the support inbox. The visitor is the Reply-To, so the footer says so. */
const supportMessage: EmailDefinition = {
  slots: ["senderName", "topicLabel", "messageRef", "url", "urlLabel"],
  render(v, shared) {
    const heading = `${v.topicLabel} from the contact form`;
    const body = `Message ${v.messageRef} from ${v.senderName}. Read it in the admin panel; the message itself isn't sent by email.`;
    const reason = `Sent by the contact form on ${shared.appHost}.`;
    const replyNote = `Reply to this email to answer ${v.senderName} directly.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="A new message from the contact form."
          heading={heading}
          reason={reason}
          replyNote={replyNote}
        >
          <P>
            Message <Strong>{v.messageRef}</Strong> from <Strong>{v.senderName}</Strong>. Read it in
            the admin panel; the message itself isn&apos;t sent by email.
          </P>
          <Action label="Open support messages" url={v.url} urlLabel={v.urlLabel} />
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Open support messages", url: v.url },
        reason,
        replyNote,
      }),
    };
  },
};

const ocrFailing: EmailDefinition = {
  slots: ["modelName", "scanCount", "since", "failure", "whatToCheck", "url", "urlLabel"],
  render(v, shared) {
    const heading = "The first OCR model keeps failing";
    const failure = `Most common failure: ${v.failure}.`;
    const next =
      "Scans go to the next model in the list, if there is one, so people may not notice. The warning on the Operations page clears when this model reads a scan, or when the OCR models are saved.";
    const reason = `You're receiving this because this address gets the support messages of ${shared.appHost}.`;
    const replyNote = "This is an automatic notice. No reply is needed.";
    return {
      html: (
        <Layout
          shared={shared}
          preheader="How its calls failed, since when, and what to check."
          heading={heading}
          reason={reason}
          replyNote={replyNote}
        >
          <P>
            <Strong>{v.modelName}</Strong> is first in the OCR model list. It failed on{" "}
            <Strong>{v.scanCount}</Strong> since {v.since} and read none.
          </P>
          <P>{failure}</P>
          <P>{v.whatToCheck}</P>
          <P>{next}</P>
          <Action label="Open Operations" url={v.url} urlLabel={v.urlLabel} />
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [
          `${v.modelName} is first in the OCR model list. It failed on ${v.scanCount} since ${v.since} and read none.`,
          failure,
          v.whatToCheck!,
          next,
        ],
        action: { label: "Open Operations", url: v.url },
        reason,
        replyNote,
      }),
    };
  },
};

const test: EmailDefinition = {
  slots: [],
  render(_v, shared) {
    const heading = "Email delivery works";
    const body = `This test was sent from the ${BRAND} admin console. If you're reading it, sign-up confirmations, password resets and invitations can be delivered too.`;
    const reason = "You're receiving this because you sent a test from the admin console.";
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Your test message arrived, so transactional email is working."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
        </Layout>
      ),
      text: plainText(shared, { heading, body: [body], reason }),
    };
  },
};

/** Step-up confirmation before an account is deleted; the only red button. */
const deleteAccount: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry", "resetUrl"],
  render(v, shared) {
    const heading = "Confirm deleting your account";
    const body = [
      `We got a request to delete your ${BRAND} account. Deleting it permanently removes the account and any workspace only you belong to, with every receipt in it. Receipts you uploaded to shared workspaces stay there. This can't be undone.`,
      "To continue, open the link and confirm on the page it opens. Until then, nothing is deleted.",
    ];
    const expiry = `The link works once and expires in ${v.expiry}.`;
    const help = contact(shared);
    const reason = `You're receiving this because deleting this ${BRAND} account was requested while signed in.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Confirm to permanently delete your account. Didn't ask for this? Don't open the link."
          heading={heading}
          reason={reason}
        >
          {body.map((p) => (
            <P key={p}>{p}</P>
          ))}
          <Action
            label="Continue to delete account"
            url={v.url}
            urlLabel={v.urlLabel}
            expiry={expiry}
            tone="danger"
          />
          <Note>
            Didn&apos;t ask for this? Don&apos;t open the link. Someone may have access to your
            account, so <InlineLink href={v.resetUrl}>reset your password</InlineLink> and{" "}
            {help.html}.
          </Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body,
        action: { label: "Continue to delete account", url: v.url, expiry },
        note: `Didn't ask for this? Don't open the link. Someone may have access to your account, so reset your password (${v.resetUrl}) and ${help.text}.`,
        reason,
      }),
    };
  },
};

/** Security notice after a password change; the action is the recovery path. */
const passwordChanged: EmailDefinition = {
  slots: ["resetUrl", "resetUrlLabel"],
  render(v, shared) {
    const heading = "Your password was changed";
    const body = `The password for your ${BRAND} account was just changed. If you made this change, you don't need to do anything.`;
    const help = contact(shared);
    const reason = `You're receiving this because the password for this ${BRAND} account changed.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="If this wasn't you, reset your password now."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Note className="mb-6">
            Didn&apos;t change it? Reset your password now and {help.html} so we can help secure
            your account.
          </Note>
          <Action label="Reset password" url={v.resetUrl} urlLabel={v.resetUrlLabel} />
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [
          body,
          `Didn't change it? Reset your password now and ${help.text} so we can help secure your account.`,
        ],
        action: { label: "Reset password", url: v.resetUrl },
        reason,
      }),
    };
  },
};

/**
 * Goes to the current address, which must approve the change (Better Auth's `url`) before the new
 * address gets its own verification email. The reset link is the "wasn't you?" path.
 */
const emailChange: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry", "currentEmail", "newEmail", "resetUrl"],
  render(v, shared) {
    const heading = "Approve your email change";
    const expiry = `This link expires in ${v.expiry}.`;
    const help = contact(shared);
    const reason = `You're receiving this because this is the sign-in address of a ${BRAND} account.`;
    const tail =
      "Approve it below, then open the link we send to the new address. If you're asked to sign in, use this address. It stays your sign-in address until both steps are done.";
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Approve the new address, or ignore this email to keep your current one."
          heading={heading}
          reason={reason}
        >
          <P>
            We got a request to change the email for your {BRAND} account from{" "}
            <Strong>{v.currentEmail}</Strong> to <Strong>{v.newEmail}</Strong>. {tail}
          </P>
          <Action label="Approve email change" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>
            Didn&apos;t ask for this? Don&apos;t open the link. Your address stays the same. Someone
            may have access to your account, so{" "}
            <InlineLink href={v.resetUrl}>reset your password</InlineLink> and {help.html}.
          </Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [
          `We got a request to change the email for your ${BRAND} account from ${v.currentEmail} to ${v.newEmail}. ${tail}`,
        ],
        action: { label: "Approve email change", url: v.url, expiry },
        note: `Didn't ask for this? Don't open the link. Your address stays the same. Someone may have access to your account, so reset your password (${v.resetUrl}) and ${help.text}.`,
        reason,
      }),
    };
  },
};

/** The step-up code for an account with no second factor. The code is never in the subject. */
const stepUpCode: EmailDefinition = {
  slots: ["code", "expiry"],
  render(v, shared) {
    const heading = "Confirm it's you";
    const body = `Enter this code in ${BRAND} to finish what you started. It works once and expires in ${v.expiry}.`;
    const note =
      "Never share this code; we will never ask you for it. Didn't ask for it? Someone may know your password, so change it.";
    const reason = `You're receiving this because someone signed in to this ${BRAND} account asked to confirm an important change.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Your one-time code to confirm an important change."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Code>{v.code}</Code>
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, { heading, body: [body, v.code], note, reason }),
    };
  },
};

/**
 * A change to how the account signs in or confirms changes. Same shape as passwordChanged: what
 * happened, then "didn't do this?" with the reset link.
 */
function factorNotice(copy: {
  heading: string | ((v: Values) => string);
  body: string | ((v: Values) => string);
  preheader: string;
  /** Slots the heading or body read, beyond the reset link. */
  slots?: readonly string[];
}): EmailDefinition {
  return {
    slots: ["resetUrl", "resetUrlLabel", ...(copy.slots ?? [])],
    render(v, shared) {
      const help = contact(shared);
      const heading = typeof copy.heading === "string" ? copy.heading : copy.heading(v);
      const body = typeof copy.body === "string" ? copy.body : copy.body(v);
      const reason = `You're receiving this because the sign-in settings of this ${BRAND} account changed.`;
      return {
        html: (
          <Layout shared={shared} preheader={copy.preheader} heading={heading} reason={reason}>
            <P>{body}</P>
            <Note className="mb-6">
              Didn&apos;t do this? Reset your password now and {help.html} so we can help secure
              your account.
            </Note>
            <Action label="Reset password" url={v.resetUrl} urlLabel={v.resetUrlLabel} />
          </Layout>
        ),
        text: plainText(shared, {
          heading,
          body: [
            body,
            `Didn't do this? Reset your password now and ${help.text} so we can help secure your account.`,
          ],
          action: { label: "Reset password", url: v.resetUrl },
          reason,
        }),
      };
    },
  };
}

const twoFactorEnabled = factorNotice({
  heading: "Two-step sign-in is on",
  body: "An authenticator app was added to your account. Signing in with your password now also asks for a code from that app.",
  preheader: "An authenticator app now guards your sign-in.",
});

const twoFactorDisabled = factorNotice({
  heading: "Two-step sign-in is off",
  body: "Two-step sign-in was turned off for your account. Signing in now only needs your password.",
  preheader: "Signing in now only needs your password.",
});

const twoFactorReset = factorNotice({
  heading: "Two-step sign-in was reset",
  body: "An administrator reset two-step sign-in on your account, removing your authenticator app and passkeys, usually because you asked for help after losing them. You've been signed out everywhere; sign in with your password and set them up again in Settings, Security.",
  preheader: "An administrator removed your authenticator app and passkeys.",
});

const backupCodesRegenerated = factorNotice({
  heading: "New backup codes",
  body: "New backup codes were created for your account. The old ones no longer work.",
  preheader: "Your old backup codes no longer work.",
});

const passkeyAdded = factorNotice({
  heading: "A passkey was added",
  body: (v) =>
    `The passkey “${v.passkeyName}” was added to your account. It can now sign you in and confirm important changes.`,
  preheader: "A new passkey can sign in to your account.",
  slots: ["passkeyName"],
});

const passkeyRemoved = factorNotice({
  heading: "A passkey was removed",
  body: (v) =>
    `The passkey “${v.passkeyName}” was removed from your account and can no longer sign you in.`,
  preheader: "That passkey can no longer sign in to your account.",
  slots: ["passkeyName"],
});

const passwordSet = factorNotice({
  heading: "A password was added",
  body: "A password was added to your account. You can now also sign in with your email address and this password.",
  preheader: "Your account can now sign in with a password.",
});

const signInConnected = factorNotice({
  heading: (v) => `${v.provider} sign-in was connected`,
  body: (v) => `${v.provider} was connected to your account. It can now sign you in to ${BRAND}.`,
  preheader: "A new way to sign in was added to your account.",
  slots: ["provider"],
});

const signInDisconnected = factorNotice({
  heading: (v) => `${v.provider} sign-in was disconnected`,
  body: (v) => `${v.provider} was disconnected from your account and can no longer sign you in.`,
  preheader: "A way to sign in was removed from your account.",
  slots: ["provider"],
});
/** Double opt-in for product updates; the link works only until it expires and subscribes nobody on its own. */
const newsletterConfirm: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry", "unsubscribeUrl"],
  render(v, shared) {
    const heading = "Confirm product updates";
    const body = `Thanks for signing up for ${BRAND} product updates. One click below confirms it, then you'll get a short note a few times a year about what changed.`;
    const expiry = `This link works for ${v.expiry}.`;
    const reason = `You're getting this because this address was used to sign up for ${BRAND} product updates.`;
    const noteText = `Didn't sign up? Just ignore this email and you won't be added. To make sure we never send updates here, unsubscribe: ${v.unsubscribeUrl}`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="One click and you're on the list. A few emails a year, no spam."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Confirm subscription" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>
            Didn&apos;t sign up? Just ignore this email and you won&apos;t be added. To make sure we
            never send updates here, <InlineLink href={v.unsubscribeUrl}>unsubscribe</InlineLink>.
          </Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Confirm subscription", url: v.url, expiry },
        note: noteText,
        reason,
      }),
    };
  },
};

/**
 * Double opt-in for the pricing question's "Email me if you build it". The copy promises one email
 * if the mode is built, never that it will be.
 */
const onDeviceConfirm: EmailDefinition = {
  slots: ["url", "urlLabel", "expiry", "unsubscribeUrl"],
  render(v, shared) {
    const heading = "Confirm one email from us";
    const body = `You asked us to email you if we build a mode that reads receipts on your phone, so the photo is never sent to us or to an AI service. We haven't built it yet. One click below confirms it, and then we'll email you once if we do.`;
    const expiry = `This link works for ${v.expiry}.`;
    const reason = `You're getting this because this address was entered under a question on the ${BRAND} pricing page.`;
    const noteText = `Didn't ask for this? Just ignore this email and you won't be added. To make sure we never email you about it, unsubscribe: ${v.unsubscribeUrl}`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="One click, and we'll email you once if we build it."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <Action label="Confirm" url={v.url} urlLabel={v.urlLabel} expiry={expiry} />
          <Note>
            Didn&apos;t ask for this? Just ignore this email and you won&apos;t be added. To make
            sure we never email you about it,{" "}
            <InlineLink href={v.unsubscribeUrl}>unsubscribe</InlineLink>.
          </Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [body],
        action: { label: "Confirm", url: v.url, expiry },
        note: noteText,
        reason,
      }),
    };
  },
};

/** Sent once, after the account exists and its address is verified. The limit is the user's plan. */
const welcome: EmailDefinition = {
  slots: ["url", "urlLabel", "planLine"],
  render(v, shared) {
    const heading = "Your account is ready";
    const intro = `Thanks for joining ${BRAND}. It turns receipt photos into spreadsheet rows: merchant, date, line items, tax and total.`;
    const steps = [
      {
        lead: "Take a photo or upload a file.",
        rest: "Photos and PDFs both work, from your phone or computer.",
      },
      {
        lead: "Check the fields.",
        rest: "Lines whose numbers don't add up are marked so you know what to fix.",
      },
      { lead: "Export a CSV,", rest: "for one receipt or your whole history." },
    ];
    const plan = v.planLine;
    const note = shared.supportEmail
      ? "Need help, or more than your plan includes? Reply to this email and we'll answer."
      : "Need help, or more than your plan includes? Use the support button in the app.";
    const reason = `You're receiving this because a ${BRAND} account was created with this address.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Three steps to your first scan, and what your plan includes."
          heading={heading}
          reason={reason}
        >
          <P>{intro}</P>
          <Steps items={steps} />
          <P>{plan}</P>
          <Action label="Scan a receipt" url={v.url} urlLabel={v.urlLabel} />
          <Note>{note}</Note>
        </Layout>
      ),
      text: plainText(shared, {
        heading,
        body: [intro, steps.map((s, i) => `${i + 1}. ${s.lead} ${s.rest}`).join("\n"), plan],
        action: { label: "Scan a receipt", url: v.url },
        note,
        reason,
      }),
    };
  },
};

/**
 * The automatic reply to a contact-form sender. It never repeats their message, and the only
 * visitor text in it is a first name the app has already cleaned (`greetingName`).
 */
const contactReply: EmailDefinition = {
  slots: ["firstName", "topicPhrase"],
  render(v, shared) {
    const heading = "We got your message";
    const body = `Hi ${v.firstName}, thanks for writing. We've received ${v.topicPhrase} and will reply to this address, usually within 2 business days.`;
    const signOff = `— The ${BRAND} team`;
    const reason = `You're receiving this because this address was entered in the contact form on ${shared.appHost}. Didn't write to us? Someone may have mistyped their address; you can ignore this email.`;
    return {
      html: (
        <Layout
          shared={shared}
          preheader="Thanks for writing. Here's when to expect a reply."
          heading={heading}
          reason={reason}
        >
          <P>{body}</P>
          <P>{signOff}</P>
        </Layout>
      ),
      text: plainText(shared, { heading, body: [body, signOff], reason }),
    };
  },
};

export const definitions = {
  verification,
  signUpConfirmation,
  accountExists,
  passwordReset,
  invitation,
  supportMessage,
  ocrFailing,
  test,
  deleteAccount,
  passwordChanged,
  emailChange,
  stepUpCode,
  twoFactorEnabled,
  twoFactorDisabled,
  twoFactorReset,
  backupCodesRegenerated,
  passkeyAdded,
  passkeyRemoved,
  passwordSet,
  signInConnected,
  signInDisconnected,
  welcome,
  contactReply,
  newsletterConfirm,
  onDeviceConfirm,
} satisfies Record<string, EmailDefinition>;

export type TemplateName = keyof typeof definitions;
