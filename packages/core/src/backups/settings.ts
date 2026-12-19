import { appSettings, eq, type DbClient } from "@receipt-ocr/db";
import { Effect } from "effect";
import { z } from "zod";
import { insertAudit, transact, type AuditActor } from "../audit";
import { Db } from "../services";

/** The `app_settings` row the panel writes and the backup runner reads before a scheduled run. */
export const BACKUP_SETTINGS_KEY = "backups";

const backupSettingsSchema = z.object({ scheduleEnabled: z.boolean() });

export type BackupSettings = z.infer<typeof backupSettingsSchema> & {
  /** When the row was last saved; null while it still uses the default (off). */
  updatedAt: Date | null;
  updatedBy: string | null;
};

/** No row, or a row that doesn't parse, means off: backups start only when an admin turns them on. */
export async function readBackupSettings(db: Pick<DbClient, "select">): Promise<BackupSettings> {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, BACKUP_SETTINGS_KEY))
    .limit(1);
  const parsed = backupSettingsSchema.safeParse(row?.value);
  return {
    scheduleEnabled: parsed.success ? parsed.data.scheduleEnabled : false,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

export const loadBackupSettings = Effect.flatMap(Db, ({ use }) => use(readBackupSettings));

/** Turns scheduled backups on or off, with its audit row in the same transaction. */
export const setBackupSchedule = (scheduleEnabled: boolean, audit: AuditActor) =>
  transact(async (tx) => {
    const previous = await readBackupSettings(tx);
    const now = new Date();
    const value = { scheduleEnabled };
    await tx
      .insert(appSettings)
      .values({ key: BACKUP_SETTINGS_KEY, value, updatedBy: audit.actor.id, updatedAt: now })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value, updatedBy: audit.actor.id, updatedAt: now },
      });
    await insertAudit(tx, {
      ...audit,
      action: "backups.schedule",
      targetType: "backup",
      targetId: BACKUP_SETTINGS_KEY,
      targetLabel: "Scheduled backups",
      metadata: { from: previous.scheduleEnabled, to: scheduleEnabled },
    });
    return { previous: previous.scheduleEnabled, next: scheduleEnabled };
  });
