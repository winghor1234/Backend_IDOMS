import { z } from 'zod';
import { barcodeShapeIssue } from '@/common/barcode/barcode-shape';
import type { RawRow, RowDecision } from '@/common/excel/types';
import { lowerKey } from '@/common/excel/name-index';

/**
 * Pure row logic for the bulk user import. The browser parses the `.xlsx` and posts JSON rows;
 * this module decides, for one row, whether it would create or update a membership and why not
 * if it wouldn't. No Prisma, no I/O — the service preloads the lookups and hands them in as
 * context.
 *
 * **Upsert on email.** A new email is invited; an email that already belongs to a live member
 * is UPDATED — the setup workbook's Users sheet is Export Data's own output, and a create-only
 * rule rejected every one of its rows ("already a member"). The writes still go through the
 * same `users.service` methods as the single-member forms, so their guards hold: the owner's
 * role is immutable, nobody changes their own role, and a badge barcode change needs
 * `platform.users.barcode`. Both role rules are pre-empted here so the dry run names them.
 *
 * **Blank on an UPDATE means "keep"**, never "clear": role, the staff fields and the barcode each stay as stored when the cell is empty. A plain re-import of an
 * unedited export therefore changes nothing. Only a CREATE has required cells.
 */

/** Preview cap. The COMMIT's cap is lower (100) — see `userImportBody` for why they differ. */
export const USER_IMPORT_MAX_ROWS = 500;


/** Blank cells arrive as '' from the reader — treat them as absent so optional fields work. */
const blankToUndefined = (value: unknown): unknown => (value === '' || value == null ? undefined : value);

const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().max(max).optional());


/**
 * Per-row shape validation. Caps mirror `inviteUserSchema` so the import cannot write a value the
 * single-invite endpoint would reject.
 *
 * `email` is `optionalText(320)`, deliberately NOT `z.email()`: a shape failure carries no `code`
 * and no `field` (see `evaluateUserRow`), so validating the address here would collapse "you left
 * it blank" and "that isn't an address" into one untranslatable English sentence. Both get their
 * own coded rejection instead.
 */
/**
 * The cells object is exported for ONE reader: `users.import.wire.test.ts`, which diffs its keys
 * against `userImportRow` (the route body) and runs the controller's `toRawRows` — a cell named
 * here but not there is stripped before this schema ever sees it.
 */
export const importRowCells = z.object({
  email: optionalText(320),
  name: optionalText(120),
  role: optionalText(200),
  staff_id: optionalText(120),
  staff_title: optionalText(120),
  staff_note: optionalText(500),
  /** The member's badge scan code (`OrganizationMember.barcode`, max 64 as on the invite body). */
  barcode: optionalText(64),
});

const importRowSchema = importRowCells
  .transform((v) => ({
    // Lowercased here, once: it is the dedup key, the index key and what `invite()` stores.
    email: (v.email ?? '').toLowerCase(),
    name: v.name && v.name.length ? v.name : null,
    role: v.role ?? '',
    staff_id: v.staff_id && v.staff_id.length ? v.staff_id : null,
    staff_title: v.staff_title && v.staff_title.length ? v.staff_title : null,
    staff_note: v.staff_note && v.staff_note.length ? v.staff_note : null,
    // `undefined`, never `null`: a blank cell must not clear a stored badge barcode.
    barcode: v.barcode && v.barcode.length ? v.barcode : undefined,
  }));

export type ParsedUserRow = z.infer<typeof importRowSchema>;

/**
 * What this org already knows about an email, including a membership that has been trashed.
 *
 * Carries the STORED membership, not just its identity: an UPDATE fills every blank cell from
 * these so `updateProfile` (full PUT semantics) never clears a value the sheet did not state,
 * and the two role guards can be pre-empted without a read.
 */
export interface ExistingMemberInfo {
  member_id: bigint;
  /** The USER id — what every `users.service` write is keyed by. */
  user_id: bigint;
  /** null = live. Set = soft-deleted, and it STILL owns `@@unique([user_id, organization_id])`. */
  deleted_at: Date | null;
  /** The org's spelling of the person, so a rejection can say WHO it matched. */
  name: string | null;
  role_id: bigint | null;
  is_owner: boolean;
  staff_id: string | null;
  staff_title: string | null;
  staff_note: string | null;
  barcode: string | null;
}

/** Remaining `max_users` headroom. `null` on the whole context means the plan sets no cap. */
export interface SeatBudget {
  limit: number;
  used: number;
}

/** Preloaded org lookups, built once per import (all keys lowercased). */
export interface UserImportContext {
  memberByEmail: Map<string, ExistingMemberInfo>;
  roleIdByName: Map<string, bigint>;
  /** Set on PREVIEW only. Null on commit, where `invite()` does the real per-row enforcement. */
  seats: SeatBudget | null;
  /**
   * The operator's own user id — `assignRole` refuses to change the caller's own role, and the
   * dry run must say so on the row rather than let the commit find out.
   */
  actingUserId: bigint;
  /**
   * `platform.users.barcode`, resolved once by the controller. Only a row that CHANGES a badge
   * barcode needs it; re-importing a stored one is not a write (see `barcodeForbidden`).
   */
  canWriteBarcode: boolean;
}

/** Parse one raw row, surfacing the first zod issue (path-prefixed) as a human message. */
export function parseUserRow(raw: RawRow): { ok: true; value: ParsedUserRow } | { ok: false; message: string } {
  const result = importRowSchema.safeParse(raw.values);
  if (result.success) return { ok: true, value: result.data };
  const issue = result.error.issues[0];
  const path = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
  return { ok: false, message: `${path}${issue?.message ?? 'invalid row'}` };
}

/**
 * Dedup key for a row: its lowercased email, or null when the cell is blank.
 *
 * Unlike the catalogue importers' name keys this one IS backed by a real unique constraint
 * (`User.email`), so a duplicate inside the file would fail at the database anyway — catching it
 * in the runner just makes it legible instead of a P2002.
 */
export function userKeyOf(raw: RawRow): string | null {
  return lowerKey(raw.values.email) || null;
}

/**
 * A rejection that names the column it is about and carries a code the client can translate.
 *
 * `field` lets the review grid render the message under that input rather than as a banner over
 * the whole card, and lets it tell when an edit to that cell has made the rejection stale.
 */
const reject = (
  code: string,
  message: string,
  field?: string,
  params?: Record<string, string>,
): RowDecision => ({
  status: 'ERROR',
  message,
  field,
  code,
  detail: params && Object.keys(params).length > 0 ? params : undefined,
});

/** Case-insensitive, trimmed — the comparison `users.barcode-guard.ts` makes. */
const sameBarcode = (a: string | null | undefined, b: string | null | undefined): boolean =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * The barcode rules shared by both verdicts: a malformed EAN-13/UPC-A is refused outright, and a
 * CHANGE (any value on a create; a different value on an update) needs the badge permission.
 */
function barcodeRejection(row: ParsedUserRow, stored: string | null, ctx: UserImportContext): RowDecision | null {
  if (row.barcode === undefined) return null;
  const issue = barcodeShapeIssue(row.barcode);
  if (issue !== null) return reject('barcodeInvalid', issue, 'barcode', { value: row.barcode });
  if (!ctx.canWriteBarcode && !sameBarcode(row.barcode, stored)) {
    return reject('barcodeForbidden', 'changing a badge barcode needs the staff barcode permission', 'barcode', {
      value: row.barcode,
    });
  }
  return null;
}

/**
 * The two rules `assignRole` enforces, applied only when the sheet actually CHANGES the role: a
 * re-import that repeats the owner's stored role must pass, or the owner row fails every time.
 */
function roleChangeRejection(row: ParsedUserRow, existing: ExistingMemberInfo, ctx: UserImportContext): RowDecision | null {
  if (!row.role) return null;
  const roleId = ctx.roleIdByName.get(lowerKey(row.role));
  if (roleId === undefined) return reject('roleNotFound', `role '${row.role}' was not found`, 'role', { value: row.role });
  if (roleId === existing.role_id) return null;
  if (existing.is_owner) {
    return reject('ownerRoleFixed', "Cannot change the owner's role", 'role', { value: row.role, matched_name: existing.name ?? '' });
  }
  if (existing.user_id === ctx.actingUserId) {
    return reject('ownRoleFixed', 'You cannot change your own role', 'role', { value: row.role });
  }
  return null;
}

/**
 * Decide CREATE / UPDATE / ERROR for one row (pure).
 *
 * `seatsPending` is how many CREATE verdicts this same preview has already handed out. The caller
 * owns that counter so this stays pure; see `UsersImportService.preview`.
 *
 * Check order matters. The seat check is LAST, after every cell has been validated, which is what
 * makes the counter count only rows that would genuinely consume a seat — a row with a bad role
 * was never going to be invited, so it must not eat someone else's seat. An UPDATE never reaches
 * it: an existing member already holds their seat.
 */
export function evaluateUserRow(raw: RawRow, ctx: UserImportContext, seatsPending = 0): RowDecision {
  const parsed = parseUserRow(raw);
  // Deliberately no code and no field: a shape failure names its own path inside the message, and
  // hanging it under one input would point at the wrong one. Same rule as every sibling importer.
  if (!parsed.ok) return { status: 'ERROR', message: parsed.message };
  const row = parsed.value;

  if (!row.email) return reject('emailRequired', 'email is required', 'email');
  if (!z.email().safeParse(row.email).success) {
    return reject('emailInvalid', `'${row.email}' is not a valid email address`, 'email', {
      value: row.email,
    });
  }

  const existing = ctx.memberByEmail.get(row.email);
  if (existing) {
    // A trashed membership still owns `@@unique([user_id, organization_id])`, so re-inviting is a
    // raw P2002 rather than a clean conflict. Say so, and point at the action that actually works.
    if (existing.deleted_at) {
      return reject(
        'memberTrashed',
        `'${row.email}' was removed from this organization — restore them from Trash instead of re-inviting`,
        'email',
        { value: row.email, matched_name: existing.name ?? '' },
      );
    }
    return (
      roleChangeRejection(row, existing, ctx) ??
      barcodeRejection(row, existing.barcode, ctx) ?? {
        status: 'UPDATE',
        detail: { matched_name: existing.name ?? '', matched_by: 'email' },
      }
    );
  }

  if (!row.role) return reject('roleRequired', 'role is required', 'role');
  if (!ctx.roleIdByName.has(lowerKey(row.role))) {
    return reject('roleNotFound', `role '${row.role}' was not found`, 'role', { value: row.role });
  }

  const barcode = barcodeRejection(row, null, ctx);
  if (barcode) return barcode;

  if (ctx.seats && ctx.seats.used + seatsPending + 1 > ctx.seats.limit) {
    const remaining = Math.max(0, ctx.seats.limit - ctx.seats.used);
    return {
      status: 'ERROR',
      code: 'seatLimitExceeded',
      message: `your plan allows ${ctx.seats.limit} users and ${remaining} seat(s) are left`,
      // NO `field`, deliberately. `field` promises "edit this cell and the rejection goes stale",
      // and no cell edit can create a seat — only removing a row or upgrading the plan can.
      detail: {
        limit: String(ctx.seats.limit),
        used: String(ctx.seats.used),
        remaining: String(remaining),
      },
    };
  }

  return { status: 'CREATE' };
}
