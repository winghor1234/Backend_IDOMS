import { AUDIT_ENTITY } from '@/common/audit';
import { AppError, ConflictError, PlanLimitExceededError } from '@/common/errors';
import { recordImportAudit } from '@/common/excel/import-audit';
import { runCommit, runPreview } from '@/common/excel/import-runner';
import { lowerKey } from '@/common/excel/name-index';
import type { ImportPreview, ImportResult, RawRow, RowCommit } from '@/common/excel/types';
import {
  type ExistingMemberInfo,
  type ParsedUserRow,
  type UserImportContext,
  evaluateUserRow,
  parseUserRow,
  userKeyOf,
} from '@/modules/users/users.import';
import { type UsersRepository, usersRepository } from '@/modules/users/users.repository';
import { type UsersService, usersService } from '@/modules/users/users.service';

/**
 * The four `users.service` writes the import is allowed to make — the same methods the invite
 * form, the role dialog, the profile form and the PATCH use, so every guard they hold holds here.
 */
export type UserImportWrites = Pick<UsersService, 'invite' | 'assignRole' | 'updateProfile' | 'update'>;


/** True for a Prisma unique-constraint violation — here, `@@unique([user_id, organization_id])`. */
function isUniqueConflict(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === 'P2002';
}

/**
 * Excel import for org members. The browser parses the filled `.xlsx` to JSON, lets the operator
 * edit, then posts the rows here — `preview` says what the commit WOULD do, `commitRows` invites
 * new emails and updates the members it already has.
 *
 * **Writes go through `usersService`, never the repository.** `invite` owns `validateAssignment`,
 * the already-a-member conflict, the plan-seat enforcement and the
 * invite token + mail; `assignRole` owns the owner/own-role guards; `updateProfile` owns the
 * barcode conflict mapping. Reaching past them would re-open every one
 * of those, and they would then drift from the single-member forms. There is deliberately no
 * path through `platform-admin/members.service.ts`, which has none of these guards.
 */
export class UsersImportService {
  constructor(
    private readonly repo: UsersRepository = usersRepository,
    private readonly writes: UserImportWrites = usersService,
  ) {}

  /**
   * Dry run over the WHOLE file: what the commit would do, with nothing written.
   *
   * Uses the same `keyOf` and `evaluate` the commit uses, so the verdict the operator approved and
   * the write cannot disagree. It also has to see the whole file at once — a client that commits
   * in chunks loses intra-file duplicate detection, since each request dedups only within itself.
   */
  async preview(
    orgId: bigint,
    actingUserId: bigint,
    rows: RawRow[],
    canWriteBarcode: boolean,
  ): Promise<ImportPreview> {
    const ctx = await this.loadContext(orgId, { withSeats: true, actingUserId, canWriteBarcode });
    /**
     * How many seats the rows ABOVE this one have already claimed.
     *
     * Incremented only on a CREATE verdict, which `evaluateUserRow` returns last — after the
     * email and role checks have all passed. So an ERROR row consumes no
     * seat, and neither does an intra-file duplicate, which `runPreview` rejects without ever
     * calling `evaluate`.
     *
     * Safe as mutable state precisely because `runPreview` is a single ordered `rows.map`.
     */
    let seatsPending = 0;
    return runPreview(rows, {
      keyOf: userKeyOf,
      evaluate: (row) => {
        const decision = evaluateUserRow(row, ctx, seatsPending);
        if (decision.status === 'CREATE') seatsPending += 1;
        return decision;
      },
    });
  }

  /**
   * Upsert the (frontend-parsed, user-edited) rows, reporting per-row CREATED/UPDATED/FAILED.
   *
   * `sendInvites` defaults off at the wire; a membership is created either way. `invitedById` is
   * also the acting user for the role guards — the same person, in both roles.
   */
  async commitRows(
    orgId: bigint,
    invitedById: bigint,
    rows: RawRow[],
    canWriteBarcode: boolean,
    sendInvites: boolean,
  ): Promise<ImportResult> {
    const ctx = await this.loadContext(orgId, { withSeats: false, actingUserId: invitedById, canWriteBarcode });
    const result = await runCommit(rows, {
      keyOf: userKeyOf,
      apply: (row) => this.applyRow(orgId, invitedById, row, ctx, sendInvites),
    });
    recordImportAudit(AUDIT_ENTITY.ORGANIZATION_MEMBER, result);
    return result;
  }

  /**
   * Preload the org's member emails + the role name→id map.
   *
   * `withSeats` is true only on `preview`. On the commit path the budget is deliberately absent,
   * so `evaluateUserRow` skips the arithmetic and each row's real enforcement is `invite()`'s own
   * `countBillableSeats` + `assertWithinLimit` — re-counted per row, which is what makes the count
   * advance correctly as memberships are created.
   */
  private async loadContext(
    orgId: bigint,
    opts: { withSeats: boolean; actingUserId: bigint; canWriteBarcode: boolean },
  ): Promise<UserImportContext> {
    const [memberByEmail, roleIdByName] = await Promise.all([
      this.repo.memberEmailIndex(orgId),
      this.repo.roleNameIndex(orgId),
    ]);

    return {
      memberByEmail,
      roleIdByName,
      // No seat caps in this system (plan entitlements were removed), so the seat check is skipped.
      seats: null,
      actingUserId: opts.actingUserId,
      canWriteBarcode: opts.canWriteBarcode,
    };
  }

  /**
   * Bring an existing member in line with the row, writing only what differs — a plain re-import
   * of an unedited export makes no write at all. Blank cells were already resolved to "keep" by
   * `evaluateUserRow`; here they read the stored value out of `existing`.
   */
  private async updateMember(orgId: bigint, actingUserId: bigint, v: ParsedUserRow, existing: ExistingMemberInfo, ctx: UserImportContext): Promise<void> {
    const role_id = v.role ? ctx.roleIdByName.get(lowerKey(v.role)) : undefined;
    if (role_id !== undefined && role_id !== existing.role_id) {
      await this.writes.assignRole(orgId, existing.user_id, actingUserId, { role_id });
    }

    const profile = {
      staff_id: v.staff_id ?? existing.staff_id,
      staff_title: v.staff_title ?? existing.staff_title,
      staff_note: v.staff_note ?? existing.staff_note,
    };
    const barcodeChanged =
      v.barcode !== undefined && v.barcode.trim().toLowerCase() !== (existing.barcode ?? '').trim().toLowerCase();
    const profileChanged =
      barcodeChanged ||
      profile.staff_id !== existing.staff_id ||
      profile.staff_title !== existing.staff_title ||
      profile.staff_note !== existing.staff_note;
    if (profileChanged) {
      // Full PUT semantics, so every field is sent — the unchanged ones straight from `existing`.
      await this.writes.updateProfile(orgId, existing.user_id, {
        ...profile,
        ...(barcodeChanged ? { barcode: v.barcode } : {}),
      });
    }

    // Platform-wide, exactly as PATCH /users/:id is — the person's name is theirs, not the org's.
    if (v.name !== null && v.name !== existing.name) {
      await this.writes.update(orgId, existing.user_id, { name: v.name });
    }
  }

  /** Invite or update one member per `evaluateUserRow`; operational errors → FAILED, translated where we can. */
  private async applyRow(
    orgId: bigint,
    invitedById: bigint,
    row: RawRow,
    ctx: UserImportContext,
    sendInvites: boolean,
  ): Promise<RowCommit> {
    const decision = evaluateUserRow(row, ctx);
    // Carry the whole rejection, not just its sentence: a chunked commit can hit a row the preview
    // never saw, and the result screen is otherwise the one place still showing English.
    if (decision.status === 'ERROR') {
      return {
        status: 'FAILED',
        message: decision.message,
        field: decision.field,
        code: decision.code,
        detail: decision.detail,
      };
    }
    const parsed = parseUserRow(row);
    if (!parsed.ok) return { status: 'FAILED', message: parsed.message };
    const v = parsed.value;

    try {
      if (decision.status === 'UPDATE') {
        // Cannot be missing: the UPDATE verdict above came from this same map.
        const existing = ctx.memberByEmail.get(v.email)!;
        await this.updateMember(orgId, invitedById, v, existing, ctx);
        return { status: 'UPDATED', detail: decision.detail };
      }

      // `evaluateUserRow` already rejected anything unresolvable, so these cannot drop one.
      const role_id = ctx.roleIdByName.get(lowerKey(v.role))!;

      await this.writes.invite(
        orgId,
        invitedById,
        {
          email: v.email,
          // `?? undefined`, not `?? null`: `InviteUserInput.name` is `.optional()`, not nullable.
          // NOTE this is a no-op when the email already has a User row from another org — invite()
          // reuses that account and never touches its name.
          name: v.name ?? undefined,
          role_id,
          staff_id: v.staff_id,
          staff_title: v.staff_title,
          staff_note: v.staff_note,
          // `undefined` lets `invite()` mint one; the shape/permission were checked by the evaluator.
          barcode: v.barcode,
        },
        sendInvites,
      );
      return { status: 'CREATED' };
    } catch (err) {
      // Seats were taken between the preview and this write — by another admin, or by an earlier
      // row of this same import. Same code the preview emits, so the result screen reads alike.
      if (err instanceof PlanLimitExceededError) {
        return { status: 'FAILED', message: err.message, code: 'seatLimitExceeded' };
      }
      // Someone invited this person while the operator was reviewing.
      if (err instanceof ConflictError) {
        return {
          status: 'FAILED',
          message: err.message,
          field: 'email',
          code: 'alreadyMember',
          detail: { value: v.email },
        };
      }
      // A trashed membership still owns `@@unique([user_id, organization_id])`. The preview
      // pre-empts this as `memberTrashed`; this catch is for the row it could not have seen.
      if (isUniqueConflict(err)) {
        return {
          status: 'FAILED',
          message: `'${v.email}' already has a membership in this organization`,
          field: 'email',
          code: 'membershipConflict',
          detail: { value: v.email },
        };
      }
      if (err instanceof AppError) return { status: 'FAILED', message: err.message };
      throw err;
    }
  }
}

export const usersImportService = new UsersImportService();
