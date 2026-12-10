import { BaseRepository } from '@/infra/prisma';

export interface FileMeta {
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
}

const NO_META: FileMeta = { filename: null, content_type: null, size_bytes: null };

/** Uploaded files (`POST /files`) that records point at by `file_id`. */
export class FileRefRepository extends BaseRepository {
  /** Name / type / size of the given files, for document lists. */
  async metaOf(organizationId: bigint, ids: bigint[]): Promise<(id: bigint) => FileMeta> {
    const rows = ids.length
      ? await this.db.file.findMany({
          where: { organization_id: organizationId, id: { in: ids } },
          select: { id: true, filename: true, content_type: true, size_bytes: true },
        })
      : [];
    const byId = new Map(rows.map(({ id, ...meta }) => [id.toString(), meta]));
    return (id) => byId.get(id.toString()) ?? NO_META;
  }

  /** Every id is a live file of the organization (a document may only point at one). */
  async allExist(organizationId: bigint, ids: bigint[]): Promise<boolean> {
    if (!ids.length) return true;
    const n = await this.db.file.count({ where: { organization_id: organizationId, id: { in: ids }, deleted_at: null } });
    return n === new Set(ids.map(String)).size;
  }
}

export const fileRefs = new FileRefRepository();
