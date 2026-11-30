import { Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/**
 * The two platform-owned notify tables.
 *
 * `PlatformNotifyConfig` is a singleton enforced by a unique index on a column that is
 * always `true`. `findFirst` plus an
 * upsert keyed on that column is what makes "save" idempotent whether or not a row exists,
 * without a nullable id or a seeded placeholder.
 */
/**
 * The writable half of the singleton. `singleton` and `revision` are the repository's own
 * business, so they are not accepted from a caller, and the sealed password widens to
 * Prisma's Json-null sentinel so "clear it" is expressible.
 */
export type NotifyConfigWrite = Omit<
  Prisma.PlatformNotifyConfigUncheckedCreateInput,
  'id' | 'singleton' | 'revision' | 'created_at' | 'updated_at' | 'smtp_password_sealed'
> & {
  smtp_password_sealed?: Prisma.InputJsonValue | typeof Prisma.DbNull;
};

export class NotifyConfigRepository extends BaseRepository {
  // ── config singleton ─────────────────────────────────────────────────────────

  findConfig() {
    return this.db.platformNotifyConfig.findFirst({ where: { singleton: true } });
  }

  /**
   * The addresses that may receive a composed test email by virtue of who they belong to.
   *
   * Every active platform staffer, not a filtered `in` lookup: `email` is stored lowercase
   * but an operator types whatever their keyboard produces, and Prisma cannot do a
   * case-insensitive `in`. Platform staff is a handful of people, so reading the column is
   * cheaper than the bug where `Souk@example.org` is refused and `souk@example.org` is not.
   */
  async findPlatformStaffEmails(): Promise<Set<string>> {
    const rows = await this.db.user.findMany({
      where: { is_platform_staff: true, deleted_at: null, status: 'ACTIVE', email: { not: null } },
      select: { email: true },
    });
    return new Set(rows.flatMap((row) => (row.email ? [row.email.trim().toLowerCase()] : [])));
  }

  /**
   * Write one block of the config and bump `revision`.
   *
   * `revision` is what the workers compare against what they last applied, so it has to
   * move on every write — including one that only changes the WhatsApp block, because a
   * worker cannot tell which half changed without re-reading anyway.
   */
  upsertConfig(data: NotifyConfigWrite) {
    return this.db.platformNotifyConfig.upsert({
      where: { singleton: true },
      // `undefined` omits on create (the column stays null) and means "leave alone" on
      // update — which is exactly the third state the sealed password needs, alongside
      // `Prisma.DbNull` for an explicit clear. A plain `null` cannot express either on a
      // `Json?` column: Prisma rejects it, precisely so this distinction has to be made.
      create: { ...data, singleton: true, revision: 1 },
      update: { ...data, revision: { increment: 1 } },
    });
  }

  // ── whatsapp destinations ────────────────────────────────────────────────────

  listDestinations() {
    return this.db.platformWhatsappDestination.findMany({
      where: { ...this.notDeleted },
      orderBy: { key: 'asc' },
    });
  }

  findDestination(id: bigint) {
    return this.db.platformWhatsappDestination.findFirst({
      where: { id, ...this.notDeleted },
    });
  }

  /**
   * Look one up by its routing key. Only ENABLED rows resolve: disabling a destination is
   * how a notification is switched off without losing a JID somebody had to fetch off a
   * phone, so a disabled row must read as absent to a producer.
   */
  findEnabledDestinationByKey(key: string) {
    return this.db.platformWhatsappDestination.findFirst({
      where: { key, enabled: true, ...this.notDeleted },
    });
  }

  /**
   * `key` is uniquely indexed across live AND soft-deleted rows, so re-adding a key that
   * was deleted must resurrect the old row rather than insert a colliding one.
   */
  findDestinationByKeyIncludingDeleted(key: string) {
    return this.db.platformWhatsappDestination.findUnique({ where: { key } });
  }

  createDestination(data: Prisma.PlatformWhatsappDestinationUncheckedCreateInput) {
    return this.db.platformWhatsappDestination.upsert({
      where: { key: data.key },
      create: data,
      update: { ...data, deleted_at: null },
    });
  }

  updateDestination(id: bigint, data: Prisma.PlatformWhatsappDestinationUncheckedUpdateInput) {
    return this.db.platformWhatsappDestination.update({ where: { id }, data });
  }

  softDeleteDestination(id: bigint) {
    return this.db.platformWhatsappDestination.update({
      where: { id },
      data: this.softDeletePatch(),
    });
  }
}

export const notifyConfigRepository = new NotifyConfigRepository();
