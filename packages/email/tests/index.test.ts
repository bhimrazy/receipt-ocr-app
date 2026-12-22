import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
const get = vi.fn();
const create = vi.fn();
const update = vi.fn();
const add = vi.fn();
const remove = vi.fn();
const createProperty = vi.fn();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
    contacts = { get, create, update, segments: { add, remove } };
    contactProperties = { create: createProperty };
  },
}));

const { contactOptedOut, sendEmail, subscribeContact, unsubscribeContact } =
  await import("../src/index");

afterEach(() => vi.restoreAllMocks());

describe("sendEmail logging", () => {
  const input = {
    to: "Person@Example.com",
    subject: "Ada Lovelace invited you to Dr Smith Clinic",
    html: "<p>h</p>",
    text: "https://app.test/accept-invitation/secret-id",
  };
  const config = { apiKey: "key", from: "x <noreply@example.com>" };

  it("never logs the address, its domain, the subject, the body or an error message", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockResolvedValueOnce({ data: { id: "1" }, error: null });
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "validation_error", message: "Invalid `to` field: Person@Example.com" },
    });
    send.mockRejectedValueOnce(new TypeError("connect ECONNREFUSED for Person@Example.com"));
    await sendEmail(config, input);
    await sendEmail(config, input);
    await sendEmail(config, input);
    await sendEmail({}, input);
    const lines = [...info.mock.calls, ...error.mock.calls].map(([line]) => String(line));
    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line.toLowerCase()).not.toContain("example.com");
      expect(line).not.toContain("Lovelace");
      expect(line).not.toContain("Smith");
      expect(line).not.toContain("secret-id");
    }
    expect(lines.map((line) => [JSON.parse(line).event, JSON.parse(line).error ?? null])).toEqual([
      ["email.sent", null],
      ["email.send_failed", { type: "ResendError", kind: "validation_error" }],
      ["email.send_failed", { type: "TypeError" }],
      ["email.not_configured", null],
    ]);
  });

  it("hands events to the configured sink instead of the console", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const log = vi.fn();
    send.mockResolvedValueOnce({ data: { id: "1" }, error: null });
    await sendEmail({ ...config, log }, input);
    expect(log).toHaveBeenCalledWith({
      event: "email.sent",
      unit: "log",
      level: "info",
      provider_message_id: "1",
    });
    expect(info).not.toHaveBeenCalled();
  });

  it("tags every outcome with the template kind and the sent one with Resend's id", async () => {
    const log = vi.fn();
    send.mockResolvedValueOnce({ data: { id: "msg_1" }, error: null });
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "rate_limit_exceeded", message: "m" },
    });
    send.mockRejectedValueOnce(new TypeError("fetch failed"));
    for (const cfg of [config, config, config, {}]) {
      await sendEmail({ ...cfg, log }, { ...input, kind: "welcome" });
    }
    expect(log.mock.calls.map(([e]) => [e.event, e.email_kind, e.provider_message_id])).toEqual([
      ["email.sent", "welcome", "msg_1"],
      ["email.send_failed", "welcome", undefined],
      ["email.send_failed", "welcome", undefined],
      ["email.not_configured", "welcome", undefined],
    ]);
  });
});

describe("sendEmail idempotency", () => {
  const input = { to: "a@example.com", subject: "s", html: "<p>h</p>", text: "t" };
  const config = { apiKey: "key", from: "x <noreply@example.com>", log: () => {} };

  it("passes the key to Resend as its idempotency option", async () => {
    send.mockClear();
    send.mockResolvedValue({ data: { id: "1" }, error: null });
    await sendEmail(config, { ...input, idempotencyKey: "job:abc" });
    expect(send.mock.calls[0][1]).toEqual({ idempotencyKey: "job:abc" });
  });

  it("surfaces only the idempotency error names, never the message", async () => {
    send.mockClear();
    for (const name of ["invalid_idempotent_request", "concurrent_idempotent_requests"]) {
      send.mockResolvedValueOnce({
        data: null,
        error: { name, message: "to a@example.com", statusCode: 409 },
      });
      const result = await sendEmail(config, input);
      expect(result).toMatchObject({ delivered: false, errorName: name });
    }
    send.mockResolvedValueOnce({
      data: null,
      error: { name: "rate_limit_exceeded", message: "m", statusCode: 429 },
    });
    expect(await sendEmail(config, input)).not.toHaveProperty("errorName");
  });

  it("sends no options without a key", async () => {
    send.mockClear();
    send.mockResolvedValue({ data: { id: "1" }, error: null });
    await sendEmail(config, input);
    expect(send.mock.calls[0][1]).toEqual({});
  });
});

describe("sendEmail reply-to", () => {
  const input = { to: "a@example.com", subject: "s", html: "<p>h</p>", text: "t" };
  const config = { apiKey: "key", from: "x <noreply@example.com>" };
  const sentWith = async (cfg: object, msg: object) => {
    send.mockClear();
    send.mockResolvedValueOnce({ data: { id: "1" }, error: null });
    await sendEmail({ ...config, ...cfg, log: () => {} }, { ...input, ...msg });
    return send.mock.calls[0][0];
  };

  it("defaults to the configured reply-to", async () => {
    expect(await sentWith({ replyTo: "support@example.com" }, {})).toMatchObject({
      replyTo: "support@example.com",
    });
  });

  it("lets a per-message reply-to win, as the contact form does", async () => {
    expect(
      await sentWith({ replyTo: "support@example.com" }, { replyTo: "visitor@example.com" }),
    ).toMatchObject({ replyTo: "visitor@example.com" });
  });

  it("sets no Reply-To without either", async () => {
    expect(await sentWith({}, {})).not.toHaveProperty("replyTo");
  });
});

describe("newsletter contacts", () => {
  const config = { apiKey: "key", segmentId: "seg", log: vi.fn() };
  const onDevice = { ...config, optOutProperty: "left_it" };
  const done = { data: {}, error: null };
  const fails = (statusCode: number) => ({ data: null, error: { name: "x", statusCode } });
  const contact = (fields: object = {}) => ({
    data: { unsubscribed: false, properties: {}, ...fields },
    error: null,
  });
  const left = contact({ properties: { left_it: { type: "string", value: "yes" } } });

  beforeEach(() => {
    for (const mock of [get, create, update, add, remove, createProperty]) {
      mock.mockReset().mockResolvedValue(done);
    }
  });

  it("does nothing without a key and a segment", async () => {
    const notConfigured = { ok: false, reason: "not_configured" };
    expect(await subscribeContact({ apiKey: "key" }, "a@b.co")).toEqual(notConfigured);
    expect(await unsubscribeContact({ segmentId: "seg" }, "a@b.co")).toEqual(notConfigured);
    expect(await contactOptedOut({ segmentId: "seg" }, "a@b.co")).toEqual(notConfigured);
    expect(get).not.toHaveBeenCalled();
  });

  it("reads the opt-out: the contact-wide flag for every list, the property for its own", async () => {
    const optedOut = async (cfg: object, found: object) => {
      get.mockResolvedValueOnce(found);
      return contactOptedOut({ ...config, ...cfg }, "a@b.co");
    };
    expect(await optedOut({}, fails(404))).toEqual({ ok: true, optedOut: false });
    expect(await optedOut({}, contact())).toEqual({ ok: true, optedOut: false });
    expect(await optedOut({}, left)).toEqual({ ok: true, optedOut: false });
    expect(await optedOut(onDevice, left)).toEqual({ ok: true, optedOut: true });
    for (const cfg of [{}, onDevice]) {
      expect(await optedOut(cfg, contact({ unsubscribed: true }))).toEqual({
        ok: true,
        optedOut: true,
      });
    }
    expect(await optedOut({}, fails(429))).toEqual({ ok: false, reason: "failed" });
  });

  it("creates a new contact, subscribed, in the segment", async () => {
    get.mockResolvedValue(fails(404));
    expect(await subscribeContact(config, "a@b.co")).toEqual({ ok: true });
    expect(create.mock.lastCall?.[0]).toEqual({
      email: "a@b.co",
      unsubscribed: false,
      segments: [{ id: "seg" }],
    });
  });

  it("adds an existing contact to the segment and changes nothing else about it", async () => {
    get.mockResolvedValue(contact());
    expect(await subscribeContact(config, "a@b.co")).toEqual({ ok: true });
    add.mockResolvedValueOnce(fails(409));
    expect(await subscribeContact(config, "a@b.co")).toEqual({ ok: true });
    expect(add.mock.lastCall?.[0]).toEqual({ email: "a@b.co", segmentId: "seg" });
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("never subscribes an address that opted out", async () => {
    get.mockResolvedValueOnce(contact({ unsubscribed: true })).mockResolvedValueOnce(left);
    expect(await subscribeContact(config, "a@b.co")).toEqual({ ok: false, reason: "opted_out" });
    expect(await subscribeContact(onDevice, "a@b.co")).toEqual({ ok: false, reason: "opted_out" });
    for (const write of [create, update, add]) expect(write).not.toHaveBeenCalled();
  });

  it("records the opt-out of an address that never joined", async () => {
    get.mockResolvedValue(fails(404));
    expect(await unsubscribeContact(config, "a@b.co")).toEqual({ ok: true });
    expect(create.mock.lastCall?.[0]).toEqual({ email: "a@b.co", unsubscribed: true });
  });

  it("records it for a property-scoped list only, so the address can still join another", async () => {
    get.mockResolvedValue(fails(404));
    // The first write is refused until the property is defined.
    create.mockResolvedValueOnce(fails(422));
    expect(await unsubscribeContact(onDevice, "a@b.co")).toEqual({ ok: true });
    expect(createProperty.mock.lastCall?.[0]).toEqual({ key: "left_it", type: "string" });
    expect(create.mock.calls.map(([contact]) => contact)).toEqual(
      Array(2).fill({ email: "a@b.co", unsubscribed: false, properties: { left_it: "yes" } }),
    );
    expect(remove).not.toHaveBeenCalled();
    get.mockResolvedValue(left);
    expect(await contactOptedOut(onDevice, "a@b.co")).toEqual({ ok: true, optedOut: true });
    expect(await subscribeContact(config, "a@b.co")).toEqual({ ok: true });
  });

  it("marks an existing contact unsubscribed", async () => {
    get.mockResolvedValue(contact());
    expect(await unsubscribeContact(config, "a@b.co")).toEqual({ ok: true });
    expect(update.mock.lastCall?.[0]).toEqual({ email: "a@b.co", unsubscribed: true });
    update.mockResolvedValueOnce(fails(500));
    expect(await unsubscribeContact(config, "a@b.co")).toEqual({ ok: false, reason: "failed" });
  });

  it("leaves a property-scoped list without touching the contact-wide flag", async () => {
    get.mockResolvedValue(contact());
    // The first write is refused until the property is defined.
    update.mockResolvedValueOnce(fails(422));
    expect(await unsubscribeContact(onDevice, "a@b.co")).toEqual({ ok: true });
    expect(remove.mock.lastCall?.[0]).toEqual({ email: "a@b.co", segmentId: "seg" });
    expect(createProperty.mock.lastCall?.[0]).toEqual({ key: "left_it", type: "string" });
    expect(update.mock.calls.map(([change]) => change)).toEqual(
      Array(2).fill({ email: "a@b.co", properties: { left_it: "yes" } }),
    );
    update.mockResolvedValue(fails(422));
    expect(await unsubscribeContact(onDevice, "a@b.co")).toEqual({ ok: false, reason: "failed" });
  });

  it("escapes an address that would change the request path", async () => {
    get.mockResolvedValue(contact());
    await unsubscribeContact(config, "a?b/c#d+e@f.co");
    const email = "a%3Fb%2Fc%23d+e@f.co";
    expect(get.mock.lastCall?.[0]).toEqual({ email });
    expect(update.mock.lastCall?.[0]).toEqual({ email, unsubscribed: true });
  });

  it("reports a failure without throwing or logging the address", async () => {
    get.mockRejectedValue(new Error("boom for a@b.co"));
    const log = vi.fn();
    const failed = { ok: false, reason: "failed" };
    expect(await subscribeContact({ ...config, log }, "a@b.co")).toEqual(failed);
    expect(await unsubscribeContact({ ...config, log }, "a@b.co")).toEqual(failed);
    for (const write of [create, update, add]) expect(write).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("b.co");
    expect(log.mock.calls[0]?.[0]).toMatchObject({ event: "email.contact_failed" });
  });
});
