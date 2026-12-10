import { z } from 'zod';
import { zOptionalEmail, zOptionalUsername } from '@/common/validation/blank-to-null';
import { zId, zIdNullable, zIdOptional } from '@/common/validation/id-schema';
import { passwordSchema } from '@/common/validation/password';
import { paginationQuery } from '@/common/utils/pagination';

/** Users == organization members (the admin portal's "Users" page). */
export const MEMBER_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'PENDING'] as const;

/** The statuses an admin can *set* on a member (PENDING is derived, never assigned). */
export const SETTABLE_MEMBER_STATUSES = ['ACTIVE', 'INACTIVE', 'SUSPENDED'] as const;

/** Work units (ໜ່ວຍງານ) a staff account belongs to — a label, permissions come from the role. */
export const MEMBER_UNITS = ['TRACKING', 'INSPECTION', 'FINANCE', 'OFFICE'] as const;

/** The list's "needs a look" filters: active without 2FA, invite link expired. */
export const MEMBER_ATTENTION = ['mfa_off', 'invite_expired'] as const;

export const listUsersQuery = paginationQuery.extend({
  // The SPA sends `search`; `q` is kept as a backward-compatible alias.
  search: z.string().trim().min(1).max(120).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
  role_id: zIdOptional(),
  branch_id: zIdOptional(),
  attention: z.enum(MEMBER_ATTENTION).optional(),
});

export const userIdParam = z.object({ id: zId() });
export const userSessionParam = z.object({ id: zId(), sessionId: zId() });

/** How a new staff member gets in: a setup link they redeem, or a password the admin sets now. */
export const INVITE_CREDENTIALS = ['invite', 'password'] as const;

/**
 * Sign-in identity: a username, an email, or both — at least one. The same shape as the
 * console's `createMemberSchema`, so both create forms send one body. A body with only an
 * `email` behaves exactly as it always did (an emailed invite). The decision table for an
 * email that already has an account lives in `users/account-provisioning.ts`.
 */
export const inviteUserSchema = z
  .object({
    email: zOptionalEmail(),
    username: zOptionalUsername(),
    name: z.string().max(120).optional(),
    role_id: zId(),
    // The staff fields are `nullable().optional()` — the SPA sends an explicit `null` for an
    // untouched optional field rather than omitting the key.
    staff_id: z.string().max(120).nullable().optional(),
    staff_title: z.string().max(120).nullable().optional(),
    staff_note: z.string().max(500).nullable().optional(),
    unit: z.enum(MEMBER_UNITS).nullable().optional(),
    branch_id: zIdNullable(),
    // Shape is checked by `users.barcode-guard.ts` (EAN-13/UPC-A check digit, control chars),
    // not here — same split as every other `*.schema.ts` that carries a barcode field.
    barcode: z.string().max(64).nullable().optional(),
    /** Absent = `invite` (the only mode before usernames existed). */
    credential: z.enum(INVITE_CREDENTIALS).optional(),
    /** Required for `credential: 'password'`, ignored otherwise. */
    password: passwordSchema.optional(),
    /** Password path only: make them choose their own at first sign-in. Defaults to true. */
    must_change_password: z.boolean().optional(),
    /**
     * Invite path only: `false` = "I'll share the link myself". Moot without an email — the
     * link is then returned to copy and nothing is sent. Defaults to true.
     */
    send_email: z.boolean().optional(),
  })
  .refine((v) => !!v.email || !!v.username, {
    message: 'Enter a username or an email',
    path: ['username'],
  })
  .refine((v) => v.credential !== 'password' || !!v.password, {
    message: 'Enter a password, or choose "Setup link"',
    path: ['password'],
  });

/**
 * PATCH /users/:id — user-level fields (matches the SPA + FastAPI `UserUpdate`).
 *
 * `username` / `email` are sign-in details: `usersService.update` applies the managed-account
 * rule to them (`users/credentials-guard.ts`) and refuses leaving the person with neither.
 * Absent = leave alone; `null` or `''` = remove.
 */
export const updateUserSchema = z
  .object({
    name: z.string().max(120).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    avatar_url: z.string().max(2048).nullable().optional(),
    username: zOptionalUsername(),
    email: zOptionalEmail(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'At least one field must be provided',
  });

/**
 * POST /users/:id/set-password — an admin sets a managed member's password. The same policy
 * a person gets when choosing their own; `must_change_password` defaults to true because the
 * admin now knows it.
 */
export const setPasswordSchema = z.object({
  password: passwordSchema,
  must_change_password: z.boolean().optional(),
});

/**
 * GET /users/username-available?username= — deliberately NOT `zUsername()`: a malformed or
 * reserved value is an ANSWER here (`reason: 'invalid' | 'reserved'` plus a suggestion), not a
 * 422, so the form can say why while the person is still typing.
 */
export const usernameAvailableQuery = z.object({
  username: z.string().trim().min(1).max(64),
});

/** PUT /users/:id/profile — staff identity of a membership. */
export const memberProfileSchema = z.object({
  staff_id: z.string().max(120).nullable().optional(),
  staff_title: z.string().max(120).nullable().optional(),
  staff_note: z.string().max(500).nullable().optional(),
  barcode: z.string().max(64).nullable().optional(),
  unit: z.enum(MEMBER_UNITS).nullable().optional(),
  /** ສາຂາ; absent = keep. */
  branch_id: zIdNullable(),
});

/** POST /users/:id/badge/regenerate — expiry is optional; omitting it keeps the current mode. */
export const badgeGenerateSchema = z.object({
  expiry_mode: z.enum(['NONE', 'EXPIRE_AT']).optional(),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
});

export type BadgeGenerateInput = z.infer<typeof badgeGenerateSchema>;

/**
 * POST /users/:id/role — assign a role. `expires_at` is accepted for wire
 * compatibility with the SPA but not persisted (the schema has no
 * `role_expires_at` column, so member role expiry is always null here).
 */
export const assignRoleSchema = z.object({
  role_id: zId(),
  expires_at: z.string().min(1).nullable().optional(),
});

/**
 * POST /users/:id/status — set the ORG-scoped member status (activate / deactivate /
 * suspend). Distinct from the legacy /activate|/deactivate routes, which flip the
 * platform-wide User.status; this locks a member out of one org only. A reason is
 * required to suspend (surfaced to the member and recorded on the membership).
 */
export const setUserStatusSchema = z
  .object({
    status: z.enum(SETTABLE_MEMBER_STATUSES),
    reason: z.string().trim().min(3).max(500).nullable().optional(),
  })
  .refine((v) => v.status !== 'SUSPENDED' || !!v.reason, {
    message: 'A reason is required to suspend a member',
    path: ['reason'],
  });

/**
 * POST /users/resend-invite — body carries the membership id. `send_email: false` re-issues
 * the link for an admin to copy without mailing the invitee again (defaults to true).
 */
export const resendInviteSchema = z.object({
  member_id: zId(),
  send_email: z.boolean().optional(),
});

/**
 * POST /users/accept-invite — public; mirrors the auth accept-invite flow. `password` is the
 * tenant policy (`common/validation/password.ts`), not a bare length check — the portal's
 * client-side form already enforces it, but this is what stops someone who skips that check
 * from setting a password like `12345678`.
 */
export const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password: passwordSchema,
  name: z.string().max(120).optional(),
});

/**
 * POST /users/me/change-password — field name `old_password` matches both the SPA
 * (platform/me change-password form) and the FastAPI `PasswordChange` reference.
 */
export const changePasswordSchema = z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(8),
});

/**
 * `POST /users/import` — the browser parses the filled `.xlsx` to JSON and posts the (edited) rows.
 * Per-cell rules are enforced downstream by `parseUserRow`; this only pins the array shape + row
 * cap, tolerating string or number cell values as they arrive from the editable grid.
 *
 * `z.number()` is not paranoia: the browser parser turns a `staff_id` of "0012" into 12. The
 * template formats that column as text, and `toCell` stringifies whatever it is handed.
 */
export const userImportRow = z.object({
  email: z.union([z.string(), z.number()]).optional(),
  name: z.union([z.string(), z.number()]).nullish(),
  role: z.union([z.string(), z.number()]).nullish(),
  staff_id: z.union([z.string(), z.number()]).nullish(),
  staff_title: z.union([z.string(), z.number()]).nullish(),
  staff_note: z.union([z.string(), z.number()]).nullish(),
  barcode: z.union([z.string(), z.number()]).nullish(),
});

/**
 * `POST /users/import/preview` — the same rows, dry-run. Deliberately the WHOLE file rather than a
 * chunk: a preview is the only place that sees every row at once, which is what makes both
 * intra-file duplicate detection and the running seat count possible before anything is written.
 *
 * Mirrors USER_IMPORT_MAX_ROWS in users.import.ts (kept literal to avoid a cycle).
 */
export const userImportPreviewBody = z.object({
  rows: z
    .array(userImportRow)
    .min(1, 'At least one row is required')
    .max(500, 'Too many rows — the import is limited to 500 rows'),
});

export const userImportBody = z.object({
  /**
   * 100, NOT the preview's 500 — the first importer whose two caps differ, deliberately.
   *
   * Every other importer's commit is one write per row. This one is ~12 queries per row
   * (validateAssignment ×2, findUserByEmail, findMembershipByUser, countBillableSeats,
   * getEntitlements, the createMembership transaction) plus an awaited mail round-trip when
   * `send_invites` is on — and `runCommit` is strictly sequential. 500 would not finish inside a
   * sane request timeout. The client chunks at 25, comfortably under.
   */
  rows: z
    .array(userImportRow)
    .min(1, 'At least one row is required')
    .max(100, 'Too many rows — commit the import in chunks of 100'),
  /**
   * Where this chunk starts in the file the operator uploaded, so `row_number` keeps counting
   * across a chunked commit instead of restarting at 2 in every request.
   */
  row_offset: z.coerce.number().int().min(0).default(0),
  /**
   * Default OFF. The membership is created either way — and already holds a plan seat, since
   * `billableSeatsWhere` counts on `status`, not `accepted_at` — so this only decides whether a
   * hundred people are mailed at once. The owner sends them later via Resend Invite.
   */
  send_invites: z.boolean().default(false),
});

export type UserImportBody = z.infer<typeof userImportBody>;
export type UserImportPreviewBody = z.infer<typeof userImportPreviewBody>;

export type ListUsersQuery = z.infer<typeof listUsersQuery>;
export type SetUserStatusInput = z.infer<typeof setUserStatusSchema>;
export type InviteUserInput = z.infer<typeof inviteUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type SetPasswordInput = z.infer<typeof setPasswordSchema>;
export type UsernameAvailableQuery = z.infer<typeof usernameAvailableQuery>;
export type MemberProfileInput = z.infer<typeof memberProfileSchema>;
export type AssignRoleInput = z.infer<typeof assignRoleSchema>;
export type ResendInviteInput = z.infer<typeof resendInviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
