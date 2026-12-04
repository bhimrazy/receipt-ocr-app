const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Receipt, group, job and request ids are UUIDs; anything else can't match one. */
export const isUuid = (id: string) => UUID.test(id);

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** What a client-made upload id must be: a v4 UUID, as `crypto.randomUUID()` makes. */
export const isUuidV4 = (id: string) => UUID_V4.test(id);
