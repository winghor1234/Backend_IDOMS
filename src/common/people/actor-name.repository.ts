import { BaseRepository } from '@/infra/prisma';

export interface ActorRef {
  id: bigint;
  name: string;
}

export type ActorLookup = (id: bigint | null) => ActorRef | null;

/** Display names for the people stamped on records (`created_by`, `actor_id` …). */
export class ActorNameRepository extends BaseRepository {
  async lookup(ids: (bigint | null)[]): Promise<ActorLookup> {
    const wanted = [...new Set(ids.filter((id): id is bigint => id !== null))];
    const users = wanted.length
      ? await this.db.user.findMany({
          where: { id: { in: wanted } },
          select: { id: true, name: true, email: true, username: true },
        })
      : [];
    const names = new Map(users.map((u) => [u.id.toString(), u.name || u.email || u.username || '—']));
    return (id) => (id === null ? null : { id, name: names.get(id.toString()) ?? '—' });
  }
}

export const actorNames = new ActorNameRepository();
