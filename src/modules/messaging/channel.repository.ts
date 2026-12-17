import type { MessageChannel, Prisma } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';

/** Saved channel settings (ຊ່ອງທາງການສົ່ງ), one row per org and channel. */
export class ChannelRepository extends BaseRepository {
  settings(organizationId: bigint) {
    return this.db.channelSetting.findMany({ where: { organization_id: organizationId } });
  }

  save(organizationId: bigint, userId: bigint, channel: MessageChannel, enabled: boolean, config: Prisma.InputJsonObject) {
    return this.db.channelSetting.upsert({
      where: { organization_id_channel: { organization_id: organizationId, channel } },
      create: { organization_id: organizationId, channel, enabled, config, updated_by: userId },
      update: { enabled, config, updated_by: userId },
    });
  }

  userContact(userId: bigint) {
    return this.db.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } });
  }
}

export const channelRepository = new ChannelRepository();
