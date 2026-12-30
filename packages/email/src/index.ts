import { Resend } from "resend";

import type { TemplateName } from "./templates";

export * from "./templates";

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Where replies go, e.g. the sender of a contact-form message. */
  replyTo?: string;
  /** The template that made the message; logged as `email_kind`. */
  kind?: TemplateName;
  /**
   * Resend's `Idempotency-Key`: a repeat of the same key and payload within 24 hours returns
   * the first send instead of mailing again; the same key with a different payload fails (409).
   * Set it from a retried job (`job:{id}`), whose earlier attempt may have been accepted
   * before the response was lost.
   */
  idempotencyKey?: string;
  /**
   * Gives up after this long and reports "failed", for a caller someone is waiting on. Resend may
   * still have accepted the message.
   */
  timeoutMs?: number;
}

/** Resend error names a caller may act on; any other name is not surfaced. */
export type SendEmailErrorName = "invalid_idempotent_request" | "concurrent_idempotent_requests";

const ACTIONABLE = new Set<string>([
  "invalid_idempotent_request",
  "concurrent_idempotent_requests",
]);

export type SendEmailResult =
  | { delivered: true; id?: string }
  | {
      delivered: false;
      reason: "not_configured" | "failed";
      error?: string;
      /** Resend's error name when it is one of `SendEmailErrorName`. */
      errorName?: SendEmailErrorName;
    };

let client: Resend | null = null;

/**
 * What this package logs: the event name, and for a failure the error's
 * name (`validation_error`, `TypeError`), never its message, the subject,
 * the recipient or their domain. Resend and network messages can quote the
 * address, and subjects can carry a workspace or inviter name.
 */
export type EmailLogEvent = {
  event: "email.sent" | "email.send_failed" | "email.not_configured" | "email.contact_failed";
  unit: "log";
  level: "info" | "error";
  email_kind?: TemplateName;
  /** Resend's id for an accepted message, to find it in the provider's logs. */
  provider_message_id?: string;
  error?: { type: string; kind?: string };
};

const CODE = /^[A-Za-z0-9_.-]{1,64}$/;
const code = (value: unknown) =>
  typeof value === "string" && CODE.test(value) ? value : undefined;

function errorOf(cause: unknown): { type: string; kind?: string } {
  if (cause instanceof Error) return { type: code(cause.name) ?? "Error" };
  const name = code((cause as { name?: unknown } | null)?.name);
  return { type: "ResendError", ...(name ? { kind: name } : {}) };
}

/** Without a `log` sink: one JSON line with the same fields, for local runs and tests. */
const consoleLog = (event: EmailLogEvent) => {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), ...event });
  if (event.level === "error") console.error(line);
  else console.info(line);
};

const kindOf = (input: SendEmailInput) => (input.kind ? { email_kind: input.kind } : {});

function resend(apiKey: string): Resend {
  if (!client) client = new Resend(apiKey);
  return client;
}

export interface MailerConfig {
  apiKey?: string;
  /** e.g. `ReceiptOCR <noreply@yourdomain.com>` */
  from?: string;
  /** Reply-To for messages that set none (e.g. the support inbox, since `from` is noreply). */
  replyTo?: string;
  /** Log the full message when no provider is configured. Development only. */
  logUndelivered?: boolean;
  /** Where events go; the web app passes the wide-event logger. Defaults to a JSON line on the console. */
  log?: (event: EmailLogEvent) => void;
}

/**
 * Sends transactional mail through Resend when it is configured. It never
 * throws: callers decide whether an undelivered message should fail.
 *
 * Without a provider only the subject is logged unless `logUndelivered` is
 * set (development, so reset and invite links stay usable locally): those
 * links are credentials, and logs are readable by more people than the
 * recipient.
 */
export async function sendEmail(
  config: MailerConfig,
  input: SendEmailInput,
): Promise<SendEmailResult> {
  const log = config.log ?? consoleLog;
  if (!config.apiKey || !config.from) {
    if (config.logUndelivered === true) {
      // Development only: the link in the mail is the way to finish a local sign-up.
      console.info(
        JSON.stringify({ event: "email.not_configured", to: input.to, text: input.text }),
      );
    } else {
      log({ event: "email.not_configured", unit: "log", level: "error", ...kindOf(input) });
    }
    return { delivered: false, reason: "not_configured" };
  }

  const replyTo = input.replyTo ?? config.replyTo;
  const options = {
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    ...(input.timeoutMs ? { signal: AbortSignal.timeout(input.timeoutMs) } : {}),
  };
  try {
    const { data, error } = await resend(config.apiKey).emails.send(
      {
        from: config.from,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        ...(replyTo ? { replyTo } : {}),
      },
      options,
    );
    if (error) {
      log({
        event: "email.send_failed",
        unit: "log",
        level: "error",
        ...kindOf(input),
        error: errorOf(error),
      });
      return {
        delivered: false,
        reason: "failed",
        error: error.message,
        ...(ACTIONABLE.has(error.name) ? { errorName: error.name as SendEmailErrorName } : {}),
      };
    }
    log({
      event: "email.sent",
      unit: "log",
      level: "info",
      ...kindOf(input),
      ...(data?.id ? { provider_message_id: data.id } : {}),
    });
    return { delivered: true, id: data?.id };
  } catch (cause) {
    log({
      event: "email.send_failed",
      unit: "log",
      level: "error",
      ...kindOf(input),
      error: errorOf(cause),
    });
    return {
      delivered: false,
      reason: "failed",
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }
}

export type ContactResult = { ok: true } | { ok: false; reason: "not_configured" | "failed" };

export interface ContactListConfig {
  /** A full-access key: a sending-only key can neither read nor manage contacts. */
  apiKey?: string;
  /** The Resend segment (formerly audience) the list's contacts belong to. */
  segmentId?: string;
  /**
   * For a list that must not change the person's other email preferences: leaving it sets this
   * contact property instead of the contact's `unsubscribed` flag, which covers every Broadcast.
   */
  optOutProperty?: string;
  log?: (event: EmailLogEvent) => void;
}

const OPTED_OUT = "yes";

/** Each contact call's limit; past it the SDK returns an error, which reads as "failed". */
const CONTACT_TIMEOUT_MS = 5_000;
const limited = () => ({ signal: AbortSignal.timeout(CONTACT_TIMEOUT_MS) });

/** The SDK puts the address in the URL path as is, and `%`, `/`, `?` and `#` are legal in one. */
const inPath = (email: string) => email.replace(/[%/?#]/g, encodeURIComponent);

/** Throws when the lookup fails, so an unreachable provider never reads as "may be mailed". */
async function contactState(
  api: Resend,
  { optOutProperty }: ContactListConfig,
  email: string,
): Promise<"missing" | "active" | "opted_out"> {
  const { data, error } = await api.contacts.get({ email: inPath(email) }, limited());
  if (error) {
    if (error.statusCode === 404) return "missing";
    throw error;
  }
  const leftList =
    optOutProperty !== undefined && data.properties?.[optOutProperty]?.value === OPTED_OUT;
  return data.unsubscribed || leftList ? "opted_out" : "active";
}

/** Runs one contact operation. Never throws, and logs only the error's name, never the address. */
async function withContacts<T>(
  config: ContactListConfig,
  run: (api: Resend, segmentId: string) => Promise<T>,
): Promise<T | Extract<ContactResult, { ok: false }>> {
  if (!config.apiKey || !config.segmentId) return { ok: false, reason: "not_configured" };
  try {
    return await run(resend(config.apiKey), config.segmentId);
  } catch (cause) {
    const log = config.log ?? consoleLog;
    log({ event: "email.contact_failed", unit: "log", level: "error", error: errorOf(cause) });
    return { ok: false, reason: "failed" };
  }
}

/** Whether the address has opted out of this list, or of every Broadcast. */
export const contactOptedOut = (config: ContactListConfig, email: string) =>
  withContacts(config, async (api) => ({
    ok: true as const,
    optedOut: (await contactState(api, config, email)) === "opted_out",
  }));

/**
 * Adds an address to the list's segment. One that opted out is left alone: a confirmation link
 * can be older than the opt-out. The state is read first because creating a contact that already
 * exists can report success (resend-node#494).
 */
export const subscribeContact = (
  config: ContactListConfig,
  email: string,
): Promise<ContactResult | { ok: false; reason: "opted_out" }> =>
  withContacts(config, async (api, segmentId) => {
    const state = await contactState(api, config, email);
    if (state === "opted_out") return { ok: false, reason: "opted_out" } as const;
    if (state === "missing") {
      const { error } = await api.contacts.create(
        { email, unsubscribed: false, segments: [{ id: segmentId }] },
        limited(),
      );
      if (error) throw error;
    } else {
      const { error } = await api.contacts.segments.add(
        { email: inPath(email), segmentId },
        limited(),
      );
      // Already in the segment is fine.
      if (error && error.statusCode !== 409 && error.statusCode !== 422) throw error;
    }
    return { ok: true } as const;
  });

/**
 * Records the opt-out on the contact, creating one for an address that never joined. Safe to
 * repeat.
 */
export const unsubscribeContact = (
  config: ContactListConfig,
  email: string,
): Promise<ContactResult> =>
  withContacts(config, async (api, segmentId) => {
    const { optOutProperty } = config;
    if (optOutProperty) {
      const write = () => leaveList(api, config, { email, segmentId, optOutProperty });
      if (!(await write()).error) return { ok: true } as const;
      // Resend refuses a property the account hasn't defined, so the first use defines it.
      await api.contactProperties.create({ key: optOutProperty, type: "string" }, limited());
      const { error } = await write();
      if (error) throw error;
      return { ok: true } as const;
    }
    const { error } =
      (await contactState(api, config, email)) === "missing"
        ? await api.contacts.create({ email, unsubscribed: true }, limited())
        : await api.contacts.update({ email: inPath(email), unsubscribed: true }, limited());
    if (error) throw error;
    return { ok: true } as const;
  });

/** One attempt at leaving a list with its own opt-out; the contact stays subscribed otherwise. */
async function leaveList(
  api: Resend,
  config: ContactListConfig,
  {
    email,
    segmentId,
    optOutProperty,
  }: { email: string; segmentId: string; optOutProperty: string },
) {
  const properties = { [optOutProperty]: OPTED_OUT };
  if ((await contactState(api, config, email)) === "missing") {
    return api.contacts.create({ email, unsubscribed: false, properties }, limited());
  }
  const removed = await api.contacts.segments.remove(
    { email: inPath(email), segmentId },
    limited(),
  );
  if (removed.error && removed.error.statusCode !== 404) throw removed.error;
  return api.contacts.update({ email: inPath(email), properties }, limited());
}
