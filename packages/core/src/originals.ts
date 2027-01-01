import { imageSize } from "@receipt-ocr/ai/image-size";
import {
  and,
  eq,
  inArray,
  receiptOriginals,
  receipts,
  sql,
  type PhotoCorner,
  type SQL,
} from "@receipt-ocr/db";
import { originalObjectKey } from "@receipt-ocr/storage";
import { Effect, Result } from "effect";
import { z } from "zod";
import { transact, type Tx } from "./audit";
import { MAX_BULK_DELETE } from "./bulk-limits";
import { InvalidInput, NotFound, StorageError, type DbError } from "./errors";
import { sniffMediaType } from "./files";
import { isUuid } from "./ids";
import { enqueueJob } from "./jobs/queue";
import { storageDeleteJob } from "./jobs/storage-delete-job";
import { withoutJpegMetadata } from "./jpeg-metadata";
import type { ReceiptScope } from "./repository";
import { Db, Storage } from "./services";
import { Settings } from "./settings";
import { annotateEvent } from "./telemetry/current";
import { errorFields, sqlState } from "./telemetry/redact";
import { MAX_ORIGINAL_BYTES } from "./upload-limits";

/**
 * The full, uncropped photo a receipt was made from, kept beside it while the admin setting
 * `originals` applies: for looking up a bad crop and for benchmarks. Nothing in the app shows it.
 */

/** Days an original is kept; then its row and file are deleted by the daily purge. */
export const ORIGINAL_RETENTION_DAYS = 90;

/** Longest the store may take over one file; the browser gives up on the request at 60 s. */
const PUT_TIMEOUT_MS = 20_000;

/** Whether the setting applies to this workspace. */
export const keepsOriginals = (organizationId: string) =>
  Effect.gen(function* () {
    const { keep } = yield* Effect.flatMap(Settings, (settings) => settings.originals);
    if (keep !== "admins") return keep === "everyone";
    const { use } = yield* Db;
    const { rows } = yield* use((db) =>
      db.execute<{ owned: boolean }>(sql`select exists (
        select 1 from member m join "user" u on u.id = m.user_id
        where m.organization_id = ${organizationId}
          and 'owner' = any(string_to_array(replace(m.role, ' ', ''), ','))
          and 'admin' = any(string_to_array(replace(coalesce(u.role, ''), ' ', ''), ','))
      ) as owned`),
    );
    return rows[0]?.owned === true;
  });

const corner = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/** What was done to the photo, as the browser reports it. */
export const originalEditSchema = z.object({
  /** 0..1 across the photo as it is stored: before the turn, from its own top left, clockwise. */
  corners: z.array(corner).length(4) satisfies z.ZodType<PhotoCorner[]>,
  rotation: z.literal([0, 90, 180, 270]),
  filter: z.enum(["original", "enhance", "grey", "bw"]),
  /**
   * Who placed the corners, whatever the detector: `automatic` (the detected outline, unchanged),
   * `adjusted` (a detected outline someone moved), `manual` (none was detected, someone cropped) or
   * `none` (not cropped, so the corners are the whole photo).
   */
  cropSource: z.enum(["automatic", "adjusted", "manual", "none"]),
  /** The photo was open in review before it was sent. With `automatic`: a person let the outline stand. */
  seen: z.boolean(),
});
export type OriginalEdit = z.infer<typeof originalEditSchema>;

export type OriginalOutcome = "kept" | "exists" | "off";

const notFound = () => new NotFound({ message: "Receipt not found" });

/** The caller's own upload in their workspace: the only receipt an original may be added to. */
const ownUpload = (receiptId: string, scope: ReceiptScope) =>
  and(
    eq(receipts.id, receiptId),
    eq(receipts.organizationId, scope.organizationId),
    eq(receipts.userId, scope.userId),
  );

/**
 * Whether this caller's original for this receipt would be stored, so the route can refuse before
 * it reads the body: `off` when the setting doesn't apply, `exists` when there is one already.
 */
export const originalWanted = (receiptId: string, scope: ReceiptScope) =>
  Effect.gen(function* () {
    if (!(yield* keepsOriginals(scope.organizationId))) return "off" as const;
    if (!isUuid(receiptId)) return yield* notFound();
    const { use } = yield* Db;
    const [row] = yield* use((db) =>
      db
        .select({ original: receiptOriginals.receiptId })
        .from(receipts)
        .leftJoin(receiptOriginals, eq(receiptOriginals.receiptId, receipts.id))
        .where(ownUpload(receiptId, scope))
        .limit(1),
    );
    if (!row) return yield* notFound();
    return row.original ? ("exists" as const) : ("wanted" as const);
  });

/**
 * Stores the original of a receipt the caller uploaded: the file first, then its row, like a
 * receipt. One per receipt, so a repeat or the loser of a race stores nothing.
 */
export const keepOriginal = (input: {
  receiptId: string;
  scope: ReceiptScope;
  body: Uint8Array;
  edit: OriginalEdit;
}) =>
  Effect.gen(function* () {
    const wanted = yield* originalWanted(input.receiptId, input.scope);
    if (wanted !== "wanted") return wanted;

    if (input.body.byteLength > MAX_ORIGINAL_BYTES) {
      return yield* new InvalidInput({ message: "The photo is too large" });
    }
    // The app's own encoder writes no EXIF of the photo; another client could send its location.
    const body = sniffMediaType(input.body) === "image/jpeg" && withoutJpegMetadata(input.body);
    const size = body ? imageSize(body) : null;
    if (!body || !size || size.width <= 0 || size.height <= 0) {
      return yield* new InvalidInput({ message: "The photo must be a JPEG" });
    }

    const storage = yield* Storage;
    const receiptId = input.receiptId.toLowerCase();
    const objectKey = originalObjectKey(receiptId, crypto.randomUUID().slice(0, 8));
    const discard = storage.remove([objectKey]).pipe(
      // The orphan sweep finds what stays behind.
      Effect.catch((error) =>
        Effect.logWarning("original.discard_failed", { error: errorFields(error) }),
      ),
    );
    yield* storage.put(objectKey, body, "image/jpeg").pipe(
      Effect.timeoutOrElse({
        duration: PUT_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(new StorageError({ message: "Storing the original took too long" })),
      }),
      // The store may have it all the same.
      Effect.tapError(() => discard),
    );
    const outcome = yield* transact(async (tx): Promise<OriginalOutcome> => {
      // Holds back the receipt's deletion until this row is there for it to find.
      const [receipt] = await tx
        .select({ id: receipts.id })
        .from(receipts)
        .where(ownUpload(receiptId, input.scope))
        .for("key share");
      if (!receipt) throw notFound();
      const rows = await tx
        .insert(receiptOriginals)
        .values({
          receiptId,
          objectKey,
          bytes: body.byteLength,
          width: size.width,
          height: size.height,
          ...input.edit,
        })
        .onConflictDoNothing()
        .returning({ id: receiptOriginals.receiptId });
      return rows.length > 0 ? "kept" : "exists";
    }).pipe(
      Effect.tapError((error) =>
        mayHaveCommitted(error)
          ? Effect.flatMap(Effect.result(isRecorded(objectKey)), (recorded) =>
              Result.isSuccess(recorded) && !recorded.success ? discard : Effect.void,
            )
          : discard,
      ),
    );
    if (outcome === "exists") yield* discard;
    yield* annotateEvent({
      original: { rotation: input.edit.rotation, filter: input.edit.filter },
    });
    return outcome;
  });

const isRecorded = (objectKey: string) =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const rows = await db
        .select({ id: receiptOriginals.receiptId })
        .from(receiptOriginals)
        .where(eq(receiptOriginals.objectKey, objectKey))
        .limit(1);
      return rows.length > 0;
    }),
  );

/** A connection lost during the transaction leaves its outcome unknown. */
function mayHaveCommitted(error: { _tag: string; cause?: unknown }) {
  if (error._tag !== "DbError") return false;
  const state = sqlState(error.cause);
  return state === undefined || state.startsWith("08");
}

/**
 * Deletes the original rows of these receipts and returns their object keys, for the caller to
 * queue with `enqueueFileDeletes` in the same transaction. The caller locks the receipts first
 * (`for update`), so no original can be added between this and their deletion.
 */
export const takeOriginals = async (tx: Tx, receiptIds: string[]) => {
  if (receiptIds.length === 0) return [];
  return tx
    .delete(receiptOriginals)
    .where(inArray(receiptOriginals.receiptId, receiptIds))
    .returning({ receiptId: receiptOriginals.receiptId, key: receiptOriginals.objectKey });
};

/** Deletes receipts the caller has locked, and their originals; returns what went and its files' keys. */
export const deleteLockedReceipts = async (tx: Tx, receiptIds: string[]) => {
  if (receiptIds.length === 0) return { ids: [], keys: [] };
  const originals = await takeOriginals(tx, receiptIds);
  const rows = await tx
    .delete(receipts)
    .where(inArray(receipts.id, receiptIds))
    .returning({ id: receipts.id, key: receipts.imageObjectKey });
  return {
    ids: rows.map((row) => row.id),
    keys: [...rows, ...originals].flatMap((row) => (row.key ? [row.key] : [])),
  };
};

/** Queues the files' deletion in `tx`, at most MAX_BULK_DELETE keys a job; returns the first job's id. */
export const enqueueFileDeletes = async (tx: Tx, keys: string[], organizationId?: string) => {
  let first: string | null = null;
  for (let start = 0; start < keys.length; start += MAX_BULK_DELETE) {
    const batch = keys.slice(start, start + MAX_BULK_DELETE);
    const job = await enqueueJob(tx, storageDeleteJob(batch, organizationId));
    if ("id" in job) first ??= job.id;
  }
  return first;
};

/** Deletes up to MAX_BULK_DELETE originals matching `where`, rows and files, leaving their receipts. */
const deleteOriginals = async (tx: Tx, where: SQL, limit = MAX_BULK_DELETE) => {
  const rows = await tx
    .select({ id: receiptOriginals.receiptId })
    .from(receiptOriginals)
    .where(where)
    .limit(Math.min(limit, MAX_BULK_DELETE));
  const taken = await takeOriginals(
    tx,
    rows.map((row) => row.id),
  );
  await enqueueFileDeletes(
    tx,
    taken.map((row) => row.key),
  );
  return taken.length;
};

/** The daily purge's step: originals past their retention. */
export const purgeOriginals = (limit: number): Effect.Effect<number, DbError, Db> =>
  Effect.flatMap(Db, ({ use }) =>
    use((db) =>
      db.transaction((tx) =>
        deleteOriginals(
          tx,
          sql`${receiptOriginals.createdAt} < now() - make_interval(days => ${ORIGINAL_RETENTION_DAYS})`,
          limit,
        ),
      ),
    ),
  );

/**
 * Deletes one batch of the originals a user uploaded and returns how many, for account deletion:
 * receipts they added to a shared workspace stay with it, but its members never saw these photos.
 */
export const deleteOriginalBatchOfUser = (tx: Tx, userId: string) =>
  deleteOriginals(
    tx,
    sql`exists (select 1 from ${receipts} where ${receipts.id} = ${receiptOriginals.receiptId} and ${receipts.userId} = ${userId})`,
  );

/** Deletes every original a user uploaded, a transaction per batch. Returns how many. */
export const deleteOriginalsOfUser = (userId: string) =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    let deleted = 0;
    for (;;) {
      const batch = yield* use((db) =>
        db.transaction((tx) => deleteOriginalBatchOfUser(tx, userId)),
      );
      deleted += batch;
      if (batch === 0) return deleted;
    }
  });

/** How many originals are kept now, and their total size. */
export const originalsKept = Effect.flatMap(Db, ({ use }) =>
  use(async (db) => {
    const [row] = await db
      .select({
        count: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${receiptOriginals.bytes}), 0)::bigint`,
      })
      .from(receiptOriginals);
    return { count: row?.count ?? 0, bytes: Number(row?.bytes ?? 0) };
  }),
);
