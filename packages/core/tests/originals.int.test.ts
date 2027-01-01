/**
 * Original photos against real Postgres and S3: who may add one and when, and that every way a
 * receipt goes takes its original's row and file with it. Skipped unless INTEGRATION=1; see
 * receipts.int.test.ts for the setup.
 */
import {
  appSettings,
  eq,
  inArray,
  jobs,
  member,
  organization,
  receiptOriginals,
  receipts,
  sql,
  user,
} from "@receipt-ocr/db";
import { originalObjectKey } from "@receipt-ocr/storage";
import { Effect, Exit, ManagedRuntime, Result } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteWorkspace, prepareUserDeletion } from "../src/admin";
import { AppLayer, type AppServices } from "../src/index";
import { enqueueJob, JOB_REGISTRY, MAINTENANCE_PURGE, STORAGE_DELETE, tick } from "../src/jobs";
import {
  makeStorageOrphanSweep,
  STORAGE_ORPHAN_SWEEP,
  storageOrphanSweepJob,
} from "../src/jobs/kinds/storage-orphan-sweep";
import {
  keepOriginal,
  originalsKept,
  originalWanted,
  ORIGINAL_RETENTION_DAYS,
  type OriginalEdit,
} from "../src/originals";
import { deleteReceipt, deleteReceipts, ingestUpload, purgeReceiptFiles } from "../src/pipeline";
import { MAX_BULK_DELETE, type ReceiptScope } from "../src/repository";
import { StorageError } from "../src/errors";
import { Db, Storage } from "../src/services";
import { Settings, type OriginalsAudience } from "../src/settings";
import { sumStorage } from "../src/storage-quota";
import { MAX_ORIGINAL_BYTES } from "../src/upload-limits";
import { ensurePersonalWorkspace } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));

type Storages = typeof Storage.Service;

const tag = `orig-${Date.now()}`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(tag)]);
/** A JPEG saying it is 1200 x 1600, with `padding` bytes of image data and, before it, `segments`. */
const photo = (padding = 100, segments: number[] = []) =>
  new Uint8Array([
    ...[0xff, 0xd8, ...segments],
    ...[0xff, 0xc0, 0x00, 0x0b, 0x08, 0x06, 0x40, 0x04, 0xb0, 0x01, 0x01, 0x11, 0x00],
    ...[0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00],
    ...new Uint8Array(padding),
    ...[0xff, 0xd9],
  ]);
const edit: OriginalEdit = {
  corners: [
    { x: 0.1, y: 0.05 },
    { x: 0.9, y: 0.06 },
    { x: 0.88, y: 0.95 },
    { x: 0.12, y: 0.94 },
  ],
  rotation: 90,
  filter: "enhance",
  cropSource: "adjusted",
  seen: true,
};

async function createUser(name: string, role?: string) {
  const id = `${tag}-${name}`;
  const email = `${id}@example.com`;
  await db((d) => d.insert(user).values({ id, name, email, emailVerified: true, role }));
  const organizationId = await run(ensurePersonalWorkspace({ id, name, email }));
  if (!organizationId) throw new Error("no workspace");
  return { userId: id, organizationId, role: "owner" } satisfies ReceiptScope;
}

const join = (userId: string, organizationId: string, role = "member") =>
  db((d) =>
    d.insert(member).values({
      id: `${tag}-m-${userId}-${organizationId}`,
      userId,
      organizationId,
      role,
      createdAt: new Date(),
    }),
  );

const upload = async (scope: ReceiptScope) =>
  (
    await run(
      ingestUpload({
        scope,
        fileName: `${tag}.jpg`,
        body: JPEG,
        limits: { perMinute: 1e6, perDay: 1e6 },
      }),
    )
  ).receipt;

const keep = (receiptId: string, scope: ReceiptScope, body = photo()) =>
  run(keepOriginal({ receiptId, scope, body, edit }));
const failure = async (effect: Effect.Effect<unknown, { _tag: string }, AppServices>) => {
  const result = await run(Effect.result(effect));
  return Result.isFailure(result) ? result.failure._tag : null;
};

const originalOf = async (receiptId: string) =>
  (
    await db((d) =>
      d.select().from(receiptOriginals).where(eq(receiptOriginals.receiptId, receiptId)),
    )
  )[0];
/** A receipt with its original, as an edited upload leaves it. */
async function kept(scope: ReceiptScope) {
  const receipt = await upload(scope);
  expect(await keep(receipt.id, scope)).toBe("kept");
  const original = await originalOf(receipt.id);
  return { id: receipt.id, file: receipt.imageObjectKey!, original: original!.objectKey };
}

const stored = async (key: string) =>
  Exit.isSuccess(await runtime.runPromiseExit(Effect.flatMap(Storage, (s) => s.get(key))));

const deleteJobsFor = (keys: string[]) =>
  db((d) =>
    d
      .select({ id: jobs.id, payload: jobs.payload })
      .from(jobs)
      .where(
        sql`${jobs.kind} = ${STORAGE_DELETE} and jsonb_exists_any(${jobs.payload} -> 'keys', array[${sql.join(
          keys.map((key) => sql`${key}`),
          sql`, `,
        )}])`,
      ),
  );
/** Runs the storage.delete jobs naming these keys, then says which files are left. */
async function filesLeft(keys: string[]) {
  const found = await deleteJobsFor(keys);
  if (found.length > 0) {
    await run(
      tick({
        worker: `${tag}-w`,
        registry: JOB_REGISTRY,
        budgetMs: 30_000,
        ids: found.map((job) => job.id),
        waitForRetries: false,
      }),
    );
  }
  const left = [];
  for (const key of keys) if (await stored(key)) left.push(key);
  return left;
}

describe.skipIf(!enabled)("original photos against Postgres + S3", () => {
  let admin: ReceiptScope;
  let owner: ReceiptScope;
  let other: ReceiptScope;
  let audit: { actor: { id: string; email: string } };

  const setKeep = (value: OriginalsAudience) =>
    run(Effect.flatMap(Settings, (s) => s.save("originals", { keep: value }, audit)));

  beforeAll(async () => {
    admin = await createUser("admin", "admin");
    owner = await createUser("owner");
    other = await createUser("other");
    audit = { actor: { id: admin.userId, email: `${admin.userId}@example.com` } };
    await setKeep("everyone");
  });

  afterEach(async () => {
    delete process.env.STORAGE_ORPHAN_SWEEP_DELETE;
  });

  afterAll(async () => {
    const orgs = await db((d) =>
      d
        .select({ id: organization.id })
        .from(organization)
        .where(sql`${organization.slug} like ${`${tag}%`}`),
    );
    for (const org of orgs) await run(purgeReceiptFiles({ organizationId: org.id }));
    await db(async (d) => {
      await d.delete(appSettings).where(eq(appSettings.key, "originals"));
      await d.delete(receiptOriginals);
      await d.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
      await d.delete(user).where(sql`${user.id} like ${`${tag}%`}`);
      await d.delete(jobs).where(sql`${jobs.kind} in (${STORAGE_DELETE}, ${STORAGE_ORPHAN_SWEEP})`);
    });
    await runtime.dispose();
  });

  describe("keeping one", () => {
    it("stores the file under originals/ with the size it reads itself, and leaves the storage quota alone", async () => {
      const receipt = await upload(owner);
      const used = await db((d) => sumStorage(d, owner.organizationId));
      const before = await run(originalsKept);
      const body = photo();
      expect(await keep(receipt.id, owner, body)).toBe("kept");

      const row = await originalOf(receipt.id);
      expect(row).toMatchObject({ bytes: body.length, width: 1200, height: 1600, ...edit });
      expect(row!.objectKey).toMatch(new RegExp(`^originals/${receipt.id}-[0-9a-f]{8}\\.jpg$`));
      expect(await stored(row!.objectKey)).toBe(true);
      expect(await db((d) => sumStorage(d, owner.organizationId))).toBe(used);
      expect(await run(originalsKept)).toEqual({
        count: before.count + 1,
        bytes: before.bytes + body.length,
      });
    });

    it("keeps one per receipt: a repeat stores nothing, and of two at once one file stays", async () => {
      const receipt = await upload(owner);
      const outcomes = await Promise.all([keep(receipt.id, owner), keep(receipt.id, owner)]);
      expect(outcomes.sort()).toEqual(["exists", "kept"]);
      const row = await originalOf(receipt.id);
      expect(await keep(receipt.id, owner)).toBe("exists");
      expect(await originalOf(receipt.id)).toEqual(row);
      const { keys } = await run(
        Effect.flatMap(Storage, (s) => s.list({ prefix: `originals/${receipt.id}` })),
      ).then((page) => ({ keys: page.objects.map((o) => o.key) }));
      expect(keys).toEqual([row!.objectKey]);
    });

    it("only for the caller's own upload in the caller's workspace", async () => {
      const receipt = await upload(owner);
      await join(other.userId, owner.organizationId, "admin");
      const asAdmin = { ...other, organizationId: owner.organizationId, role: "admin" };
      for (const scope of [other, asAdmin]) {
        expect(await failure(originalWanted(receipt.id, scope))).toBe("NotFound");
        expect(
          await failure(keepOriginal({ receiptId: receipt.id, scope, body: photo(), edit })),
        ).toBe("NotFound");
      }
      expect(await failure(originalWanted("nope", owner))).toBe("NotFound");
      expect(await originalOf(receipt.id)).toBeUndefined();
    });

    it("refuses anything but a JPEG, and one over the size cap", async () => {
      const receipt = await upload(owner);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      for (const body of [png, JPEG, photo(MAX_ORIGINAL_BYTES)]) {
        expect(
          await failure(keepOriginal({ receiptId: receipt.id, scope: owner, body, edit })),
        ).toBe("InvalidInput");
      }
      expect(await originalOf(receipt.id)).toBeUndefined();
    });

    it("stores none of the photo's metadata, which can hold where it was taken", async () => {
      const receipt = await upload(owner);
      const exif = [...new TextEncoder().encode("Exif\0\0GPSLatitude 27.7172")];
      const tagged = photo(100, [0xff, 0xe1, 0, exif.length + 2, ...exif]);
      expect(await keep(receipt.id, owner, tagged)).toBe("kept");
      const row = await originalOf(receipt.id);
      expect(row).toMatchObject({ bytes: photo().length, width: 1200, height: 1600 });
      const file = await run(Effect.flatMap(Storage, (s) => s.get(row!.objectKey)));
      expect(new Uint8Array(file)).toEqual(photo());
    });

    it("leaves no file behind when storing it fails, or its row can't be added", async () => {
      const receipt = await upload(owner);
      const attempt = async (change: (real: Storages) => Partial<Storages>) => {
        const keys: string[] = [];
        const real = await run(Storage);
        const spied = {
          ...real,
          put: (...input: Parameters<Storages["put"]>) => {
            keys.push(input[0]);
            return real.put(...input);
          },
        };
        const failed = await failure(
          keepOriginal({ receiptId: receipt.id, scope: owner, body: photo(), edit }).pipe(
            Effect.provideService(Storage, { ...spied, ...change(spied) }),
          ),
        );
        expect(keys).toHaveLength(1);
        return { failed, left: await stored(keys[0]!) };
      };
      // The store took the file, but its answer was lost.
      const lost = new StorageError({ message: "socket hang up" });
      expect(
        await attempt((s) => ({
          put: (...input) => Effect.andThen(s.put(...input), Effect.fail(lost)),
        })),
      ).toEqual({ failed: "StorageError", left: false });
      // The receipt is deleted while the file is being stored.
      expect(
        await attempt((s) => ({
          put: (...input) =>
            Effect.andThen(
              s.put(...input),
              Effect.promise(() => run(deleteReceipt({ receiptId: receipt.id, scope: owner }))),
            ),
        })),
      ).toEqual({ failed: "NotFound", left: false });
      expect(await originalOf(receipt.id)).toBeUndefined();
    });

    it("after a lost database answer, keeps the file only if its row was committed", async () => {
      const real = await run(Db);
      const attempt = async (committed: boolean) => {
        const receipt = await upload(owner);
        const client = new Proxy(real.client, {
          get: (target, name, self) =>
            name === "transaction"
              ? async (body: Parameters<typeof target.transaction>[0]) => {
                  if (committed) await target.transaction(body);
                  throw new Error("Connection terminated unexpectedly");
                }
              : Reflect.get(target, name, self),
        });
        const failed = await failure(
          keepOriginal({ receiptId: receipt.id, scope: owner, body: photo(), edit }).pipe(
            Effect.provideService(Db, { ...real, client }),
          ),
        );
        const page = await run(
          Effect.flatMap(Storage, (s) => s.list({ prefix: `originals/${receipt.id}` })),
        );
        const row = await originalOf(receipt.id);
        return { failed, files: page.objects.length, row: row !== undefined };
      };
      expect(await attempt(true)).toEqual({ failed: "DbError", files: 1, row: true });
      expect(await attempt(false)).toEqual({ failed: "DbError", files: 0, row: false });
    });

    it("follows the setting: nobody, then only workspaces an administrator owns", async () => {
      const theirs = await upload(owner);
      const admins = await upload(admin);
      try {
        await setKeep("off");
        expect(await keep(admins.id, admin)).toBe("off");
        await setKeep("admins");
        expect(await keep(theirs.id, owner)).toBe("off");
        expect(await keep(admins.id, admin)).toBe("kept");
        // An administrator who is only a member doesn't make it an admin workspace.
        await join(admin.userId, other.organizationId);
        expect(await run(originalWanted(theirs.id, other))).toBe("off");
      } finally {
        await setKeep("everyone");
      }
    });
  });

  describe("deleting", () => {
    it("a receipt, singly and in bulk, deletes the original's row and file with it", async () => {
      const [one, two, three, left] = [
        await kept(owner),
        await kept(owner),
        await kept(owner),
        await kept(owner),
      ];
      await run(deleteReceipt({ receiptId: one.id, scope: owner }));
      await run(deleteReceipts({ scope: owner, target: { ids: [two.id, three.id] } }));
      const gone = [one, two, three];
      for (const { id } of gone) expect(await originalOf(id)).toBeUndefined();
      expect(await filesLeft(gone.flatMap((r) => [r.file, r.original]))).toEqual([]);
      expect(await filesLeft([left.file, left.original])).toEqual([left.file, left.original]);
      expect(await originalOf(left.id)).toBeDefined();
    });

    it("splits a full bulk delete's files, twice as many with originals, into jobs the queue accepts", async () => {
      const q = `${tag}-many`;
      await db((d) =>
        d.execute(sql`
          with made as (
            insert into receipts (organization_id, user_id, status, file_name, image_object_key)
            select ${owner.organizationId}, ${owner.userId}, 'completed', ${q} || n || '.jpg', ${`${tag}/many/`} || n || '.jpg'
            from generate_series(1, ${MAX_BULK_DELETE}) n
            returning id)
          insert into receipt_originals (receipt_id, object_key, bytes, width, height, corners, rotation, filter, crop_source, seen)
          select id, 'originals/' || id || '-00000000.jpg', 10, 1, 1, '[]', 0, 'grey', 'none', false from made`),
      );
      const result = await run(
        deleteReceipts({
          scope: owner,
          target: { filters: { q }, expected: MAX_BULK_DELETE },
          checked: true,
        }),
      );
      expect(result.deleted).toBe(MAX_BULK_DELETE);
      const queued = await db((d) =>
        d
          .select({ id: jobs.id, payload: jobs.payload })
          .from(jobs)
          .where(
            sql`${jobs.kind} = ${STORAGE_DELETE} and (${jobs.payload}::text like ${`%${tag}/many/%`} or ${jobs.payload}::text like '%-00000000.jpg%')`,
          ),
      );
      expect(queued.map((job) => (job.payload as { keys: string[] }).keys.length)).toEqual([
        MAX_BULK_DELETE,
        MAX_BULK_DELETE,
      ]);
      expect(queued.map((job) => job.id)).toContain(result.jobId);
      await db((d) =>
        d.delete(jobs).where(
          inArray(
            jobs.id,
            queued.map((job) => job.id),
          ),
        ),
      );
    });

    it("a workspace, as an administrator, deletes its originals", async () => {
      const gone = await createUser("ws");
      const receipt = await kept(gone);
      expect(await run(deleteWorkspace(gone.organizationId, audit))).toMatchObject({ files: 2 });
      expect(await originalOf(receipt.id)).toBeUndefined();
      expect(await filesLeft([receipt.file, receipt.original])).toEqual([]);
    });

    it("an account, by its owner or an administrator, deletes every original it uploaded, in shared workspaces too", async () => {
      for (const [name, by] of [
        ["self", undefined],
        ["by-admin", audit],
      ] as const) {
        const gone = await createUser(name);
        await join(gone.userId, owner.organizationId);
        const solo = await kept(gone);
        const shared = await kept({
          ...gone,
          organizationId: owner.organizationId,
          role: "member",
        });
        await run(prepareUserDeletion(gone.userId, by));
        await db((d) => d.delete(user).where(eq(user.id, gone.userId)));

        expect(await originalOf(solo.id)).toBeUndefined();
        expect(await originalOf(shared.id)).toBeUndefined();
        // The shared workspace keeps the receipt itself.
        expect(await filesLeft([solo.file, solo.original, shared.original, shared.file])).toEqual([
          shared.file,
        ]);
      }
    });

    it("an account's final step takes an original that arrived after the batches", async () => {
      const gone = await createUser("late");
      const scope = { ...gone, organizationId: owner.organizationId, role: "member" };
      await join(gone.userId, owner.organizationId);
      const shared = await kept(scope);
      const late = await upload(scope);
      // The first empty batch ends the loop; this one lands right after it.
      const real = await run(Db);
      let landed = false;
      const use: typeof real.use = (query) =>
        real.use(query).pipe(
          Effect.tap((result) => {
            if (landed || result !== 0) return Effect.void;
            landed = true;
            return Effect.promise(() => keep(late.id, scope));
          }),
        );
      const result = await run(
        prepareUserDeletion(gone.userId).pipe(Effect.provideService(Db, { ...real, use })),
      );
      expect(landed).toBe(true);
      expect(result.files).toBe(2);
      expect(await originalOf(shared.id)).toBeUndefined();
      expect(await originalOf(late.id)).toBeUndefined();
      await db((d) => d.delete(user).where(eq(user.id, gone.userId)));
    });

    it("a delete waits for an original being added, then takes it too", async () => {
      const receipt = await upload(owner);
      let release = () => {};
      let locked = () => {};
      const inserted = new Promise<void>((resolve) => (locked = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      const real = await run(Db);
      // keepOriginal's own transaction, kept open between its insert and its commit.
      const client = new Proxy(real.client, {
        get: (target, name, self) =>
          name === "transaction"
            ? (body: Parameters<typeof target.transaction>[0]) =>
                target.transaction(async (tx) => {
                  const result = await body(tx);
                  locked();
                  await held;
                  return result;
                })
            : Reflect.get(target, name, self),
      });
      const keeping = run(
        keepOriginal({ receiptId: receipt.id, scope: owner, body: photo(), edit }).pipe(
          Effect.provideService(Db, { ...real, client }),
        ),
      );
      await inserted;
      const deleting = run(deleteReceipt({ receiptId: receipt.id, scope: owner }));
      await vi.waitFor(async () => {
        const { rows } = await db((d) =>
          d.execute(
            sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
          ),
        );
        expect(rows.length).toBeGreaterThan(0);
      });
      release();
      expect(await keeping).toBe("kept");
      await deleting;
      expect(await originalOf(receipt.id)).toBeUndefined();
      const page = await run(
        Effect.flatMap(Storage, (s) => s.list({ prefix: `originals/${receipt.id}` })),
      );
      expect(page.objects).toHaveLength(1);
      expect(await filesLeft([page.objects[0]!.key])).toEqual([]);
    });

    it("purging a workspace's files includes its originals", async () => {
      const gone = await createUser("files");
      const receipt = await kept(gone);
      await run(purgeReceiptFiles({ organizationId: gone.organizationId }));
      expect(await stored(receipt.file)).toBe(false);
      expect(await stored(receipt.original)).toBe(false);
    });

    it("a receipt with an original can't be deleted past it, so no path can leave the file behind", async () => {
      const receipt = await kept(owner);
      const bare = db((d) => d.delete(receipts).where(eq(receipts.id, receipt.id)));
      await expect(bare).rejects.toThrow();
      expect(await originalOf(receipt.id)).toBeDefined();
    });
  });

  it("the daily purge deletes originals past their retention, row and file, and keeps their receipts", async () => {
    const old = await kept(owner);
    const recent = await kept(owner);
    const age = (id: string, days: number) =>
      db((d) =>
        d
          .update(receiptOriginals)
          .set({ createdAt: new Date(Date.now() - days * 86_400_000) })
          .where(eq(receiptOriginals.receiptId, id)),
      );
    await age(old.id, ORIGINAL_RETENTION_DAYS + 0.1);
    await age(recent.id, ORIGINAL_RETENTION_DAYS - 0.1);
    const queued = await db((d) =>
      enqueueJob(d, { kind: MAINTENANCE_PURGE, payload: {}, maxAttempts: 1 }),
    );
    if (!("id" in queued)) throw new Error("not queued");
    await run(
      tick({
        worker: `${tag}-w`,
        registry: JOB_REGISTRY,
        budgetMs: 30_000,
        ids: [queued.id],
        waitForRetries: false,
      }),
    );
    expect(await originalOf(old.id)).toBeUndefined();
    expect(await originalOf(recent.id)).toBeDefined();
    const files = [old.file, old.original, recent.file, recent.original];
    expect(await filesLeft(files)).toEqual([old.file, recent.file, recent.original]);
    await db((d) => d.delete(jobs).where(eq(jobs.id, queued.id)));
  });

  it("the orphan sweep deletes an original no row points at, and leaves one that has its row", async () => {
    process.env.STORAGE_ORPHAN_SWEEP_DELETE = "true";
    const live = await kept(owner);
    // What a request that died between the file and its row leaves.
    const orphan = originalObjectKey(live.id, "deadbeef");
    await run(Effect.flatMap(Storage, (s) => s.put(orphan, photo(), "image/jpeg")));
    const sweep = makeStorageOrphanSweep({ graceMs: -60_000, pages: 5 });
    const queued = await db((d) =>
      // Only this receipt's keys: the local bucket is shared with other databases.
      enqueueJob(
        d,
        storageOrphanSweepJob({ day: "2026-01-03", part: 0, prefix: `originals/${live.id}` }),
      ),
    );
    if (!("id" in queued)) throw new Error("not queued");
    await run(
      tick({
        worker: `${tag}-w`,
        registry: { [sweep.kind]: sweep },
        budgetMs: 30_000,
        ids: [queued.id],
        waitForRetries: false,
      }),
    );
    expect(await filesLeft([live.original, orphan])).toEqual([live.original]);
  });
});
