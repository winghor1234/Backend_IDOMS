import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { fileRefs } from '@/common/files/file-ref.repository';
import { type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import type { AddDocumentInput } from '@/modules/obligations/obligation.schema';
import { evidence, type ObligationService, obligationService } from '@/modules/obligations/obligation.service';
import type { ObligationDetailView } from '@/modules/obligations/obligation.types';

/** Statuses that no longer take new evidence. */
const FINISHED = ['CLOSED', 'CANCELLED'];

/**
 * ຫຼັກຖານປະກອບ of an obligation: files are uploaded first (`POST /files`), then attached here.
 * Attaching is allowed until the obligation is finished; removing only while it can be edited.
 */
export class ObligationDocumentService {
  constructor(
    private readonly repo: ObligationRepository = obligationRepository,
    private readonly obligations: ObligationService = obligationService,
  ) {}

  async add(organizationId: bigint, userId: bigint, id: bigint, input: AddDocumentInput): Promise<ObligationDetailView> {
    const o = await this.obligations.get(organizationId, id);
    if (FINISHED.includes(o.status)) throw new ConflictError('A finished obligation takes no new evidence');
    if (!(await fileRefs.allExist(organizationId, [input.file_id]))) throw new BadRequestError('File not found — upload it first');
    await this.repo.addDocuments([evidence(organizationId, id, input.file_id, userId, input.title)]);
    return this.obligations.get(organizationId, id);
  }

  async remove(organizationId: bigint, id: bigint, docId: bigint): Promise<ObligationDetailView> {
    const o = await this.obligations.get(organizationId, id);
    if (!o.editable) throw new ConflictError('Evidence of a submitted obligation cannot be removed');
    if (!(await this.repo.findDocument(id, docId))) throw new NotFoundError('Document not found');
    await this.repo.removeDocument(docId);
    return this.obligations.get(organizationId, id);
  }
}

export const obligationDocumentService = new ObligationDocumentService();
