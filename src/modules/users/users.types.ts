/** Role summary embedded in a member (matches the admin-portal RoleSummary). */
export interface MemberRoleView {
  id: bigint;
  name: string;
  is_system: boolean;
}

/**
 * The merged member+user view returned by the users feature. Flattened to match
 * the admin-portal's `PlatformMember` contract: user fields are hoisted to the
 * top level, `id` is the USER id (what the UI routes and mutates by) and
 * `member_id` is the OrganizationMember (membership) id.
 */
export interface MemberView {
  /** User id — the admin-portal navigates and mutates by this. */
  id: bigint;
  email: string | null;
  /** Sign-in ID for people without an email. Null for accounts that sign in by email only. */
  username: string | null;
  name: string | null;
  phone: string | null;
  avatar_url: string | null;
  /** ACTIVE | INACTIVE | SUSPENDED | PENDING (PENDING = invite not yet accepted). */
  status: string;
  last_login_at: string | null;
  mfa_enabled: boolean;
  /** An admin set their password and they have not replaced it yet. */
  must_change_password: boolean;
  /**
   * Whether the CALLER may change this person's username / email / password / 2FA — the
   * managed-account rule (`users/credentials-guard.ts`). False for yourself, the owner, platform
   * staff, anyone who also belongs to another org, and (unless you are the owner) anyone who
   * manages users. Password actions additionally need `accepted_at`.
   */
  can_manage_credentials: boolean;
  /** OrganizationMember id (the membership row). */
  member_id: bigint;
  role: MemberRoleView | null;
  role_id: bigint | null;
  is_owner: boolean;
  /**
   * The MEMBERSHIP row's timestamps, not the User account's.
   *
   * `invited_at` below is when the invite was issued and never moves again; these two are what
   * Export Data's date range tests against, so a member whose branches or staff details were
   * edited last week is findable by "Last updated".
   */
  created_at: string;
  updated_at: string;
  invited_at: string;
  invited_by_id: bigint | null;
  invitation_expires_at: string | null;
  accepted_at: string | null;
  role_expires_at: string | null;
  last_active_at: string | null;
  staff_id: string | null;
  staff_title: string | null;
  staff_note: string | null;
  /** Work unit (ໜ່ວຍງານ): TRACKING | INSPECTION | FINANCE | OFFICE. */
  unit: string | null;
  /** ສາຂາ the member belongs to. */
  branch: { id: bigint; name: string } | null;
  /** Why the member was suspended / deactivated, when a reason was given. */
  status_reason: string | null;
  barcode: string | null;
  has_badge: boolean;
}

/**
 * Staff badge — the scan credential a clock-in kiosk resolves.
 * Deliberately separate from `MemberView`: badge management is its own admin surface
 * (`/:id/badge`), not folded into the member profile.
 * Never carries `badge_token` raw — see `users.service.ts#toBadgeView`.
 */
export interface BadgeView {
  member_id: bigint;
  barcode: string | null;
  /** Ready-to-render QR payload — an opaque scan string, not a URL (never publicly resolvable). */
  qr_payload: string | null;
  expiry_mode: string;
  expires_at: string | null;
  generated_at: string | null;
  is_expired: boolean;
}

/** `POST /modules/staff/badge/resolve` result — mirrors the photo-import resolve verdicts. */
export type BadgeResolveVerdict = 'MATCHED' | 'NOT_FOUND' | 'TRASHED' | 'EXPIRED' | 'INVALID';

export interface BadgeResolveResult {
  verdict: BadgeResolveVerdict;
  member?: {
    member_id: bigint;
    user_id: bigint;
    name: string | null;
    avatar_url: string | null;
  };
}

/**
 * User-level view returned by user-scoped endpoints (invite / accept-invite /
 * activate / deactivate / PATCH). Matches the admin-portal `PlatformUser` contract.
 */
export interface UserView {
  id: bigint;
  email: string | null;
  username: string | null;
  name: string | null;
  phone: string | null;
  avatar_url: string | null;
  status: string;
  email_verified_at: string | null;
  last_login_at: string | null;
  mfa_enabled: boolean;
  must_change_password: boolean;
  created_at: string;
}

/**
 * Response after adding a staff member (or re-issuing their invite). Matches the admin-portal
 * `InviteIssuedResponse` contract.
 *
 * `credential: 'password'` — the admin set a password, the member is active at once, and there
 * is no link: the three invite fields are null (the same shape as the console's
 * `AdminOrgMemberCreated`). The password itself is never echoed back; the admin typed it.
 */
export interface InviteIssued {
  user: UserView;
  member_id: bigint;
  credential: 'invite' | 'password';
  /** The raw token, shown once. */
  invite_token: string | null;
  /** Ready-to-share redemption link, built from WEB_BASE_URL (the tenant app). */
  invite_url: string | null;
  invitation_expires_at: string | null;
  /** True when an email was requested (vs. "copy the link"), the person HAS an email, and the
   *  outbox row committed — i.e. queued for delivery, not confirmed delivered. */
  invite_emailed: boolean;
}

/** Aggregate member counts for the Users page stat cards + tab badges (derived status). */
export interface UserStatsView {
  total: number;
  active: number;
  inactive: number;
  suspended: number;
  pending: number;
  mfa_enabled: number;
  /** Active members who have not turned on 2FA. */
  mfa_off: number;
  /** Invites whose link ran out before it was used. */
  invite_expired: number;
}

/**
 * Admin-initiated password reset.
 *
 * `reset_url` is returned only for a MANAGED account (`users/credentials-guard.ts`) — for
 * anyone else (the owner, someone who also belongs to another shop…) handing the admin a
 * working link to set that person's password would be a takeover, so it is emailed to them
 * and `reset_url` is null. A managed account with no email gets the link only.
 */
export interface PasswordResetIssued {
  reset_url: string | null;
  expires_in: number;
  /** Queued to the person's own inbox (they have an email). */
  emailed: boolean;
}
