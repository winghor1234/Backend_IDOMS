/**
 * Response shapes for the platform-STAFF console. These MUST match the admin SPA's
 * orgs module types field-for-field (the frontend types the fetch results directly
 * — there is no response envelope).
 */

// ── Orgs ─────────────────────────────────────────────────────────

export interface AdminOrgListItem {
  id: bigint;
  name: string;
  slug: string;
  /** ACCESS status (OrganizationStatus): ACTIVE | SUSPENDED | ARCHIVED. */
  access_status: string;
  status_reason: string | null;
  status_changed_at: string | null;
  /** Set only while ARCHIVED — when the purge falls due. */
  deletion_scheduled_at: string | null;
  member_count: number;
  created_at: string;
}

/** Paginated org list — the `{ items, total, limit, offset }` envelope from `paginate()`. */
export interface AdminOrgListPage {
  items: AdminOrgListItem[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Result of creating an org. The owner's credential appears exactly once and only in one
 * of two shapes, matching the chosen path:
 *  - `invite_token` — the raw accept-invite token (the SPA composes the shareable link;
 *    the backend has no app-URL, and the tenant invite flow returns a token the same
 *    way). Shown once, never recoverable — only its hash is stored, so the SPA must
 *    surface it, not swallow it into a toast.
 *  - `temp_password` — echoed back only when staff set one, so the console can display
 *    what to read out. Never stored in plaintext.
 */
export interface AdminOrgCreated {
  organization: {
    id: bigint;
    name: string;
    slug: string;
    currency_code: string;
    locale: string;
    timezone: string;
  };
  owner: {
    user_id: bigint;
    /** At least one of the two is set — it is how the owner signs in. */
    email: string | null;
    username: string | null;
    /** true when the owner is a pre-existing account added to this org. */
    existing_account: boolean;
  };
  invite_token: string | null;
  /**
   * Ready-to-share redemption link for `invite_token`, or null on the password path.
   * Built from WEB_BASE_URL so the console never has to know the tenant app's origin.
   */
  invite_url: string | null;
  invitation_expires_at: string | null;
  /** True when an invite was issued TO AN EMAIL and the outbox row committed — i.e. queued
   *  for delivery, not confirmed delivered. False on the password path and for a
   *  username-only owner, whose link is only ever handed over directly. */
  invite_emailed: boolean;
  temp_password: string | null;
}

/**
 * Aggregate counts for the orgs list stat cards. Deliberately unfiltered — the cards are
 * a global tally that doubles as the status filter, so they must not shrink as the user
 * narrows the list. Mirrors the tenant-side `GET /users/stats` contract.
 */
export interface AdminOrgStats {
  /** Live orgs (ACTIVE + SUSPENDED); excludes ARCHIVED, matching the list's default view. */
  total: number;
  active: number;
  suspended: number;
  archived: number;
  /** Memberships with an outstanding invite across every live org. */
  pending_invites: number;
}

/** One member row for the staff console's per-org Members tab. */
export interface AdminOrgMember {
  member_id: bigint;
  user_id: bigint;
  email: string | null;
  /** Sign-in ID for people without an email. */
  username: string | null;
  name: string | null;
  phone: string | null;
  avatar_url: string | null;
  /** ACTIVE | INACTIVE | SUSPENDED | PENDING — PENDING derived from a null accepted_at. */
  status: string;
  status_reason: string | null;
  role: { id: bigint; name: string; is_system: boolean } | null;
  role_id: bigint | null;
  is_owner: boolean;
  staff_title: string | null;
  invited_at: string;
  invitation_expires_at: string | null;
  accepted_at: string | null;
  last_active_at: string | null;
  last_login_at: string | null;
  /** Their password was set by an admin and they have not replaced it yet. */
  must_change_password: boolean;
}

export interface AdminOrgMemberPage {
  items: AdminOrgMember[];
  total: number;
  limit: number;
  offset: number;
}

/** Result of adding a member — mirrors AdminOrgCreated's credential handling. */
export interface AdminOrgMemberCreated {
  member: AdminOrgMember;
  invite_token: string | null;
  invite_url: string | null;
  invitation_expires_at: string | null;
  /** True when an invite was issued TO AN EMAIL and the outbox row committed — i.e.
   *  queued for delivery, not confirmed delivered. False on the password path and for a
   *  username-only member. */
  invite_emailed: boolean;
  temp_password: string | null;
}

/** Result of issuing or re-issuing an invite on its own (resend-invite). */
export interface AdminInviteIssued {
  invite_token: string;
  invite_url: string;
  invitation_expires_at: string;
  /** True once the outbox row for this invite has committed — queued for delivery,
   *  not confirmed delivered. False for a member with no email: nothing was sent, the
   *  link is for the staffer to hand over. There is no longer a "send attempted and
   *  failed" case: that now throws instead of returning here. */
  invite_emailed: boolean;
}

/**
 * Result of issuing a password reset for a member. `reset_url` is returned as well as
 * emailed so a staffer can hand the link over directly — the usual reason support does
 * this at all is that the member's mailbox is the thing that is broken.
 *
 * `emailed` is true once the outbox row for this reset has committed — queued for
 * delivery, not confirmed delivered — same meaning as `invite_emailed`. It is false only
 * for a member with no email, who gets the link from the staffer and nothing in a mailbox;
 * a failed write throws rather than returning `emailed: false`.
 */
export interface AdminPasswordResetIssued {
  reset_url: string;
  /** Seconds until the grant expires (env.resetTtlSec). */
  expires_in: number;
  emailed: boolean;
}

/**
 * The org's owner, surfaced on the detail response so the console can show who to contact
 * (and reset) without loading the Members tab. Null only as a data-integrity edge — every
 * org is created with one.
 */
export interface AdminOrgOwner {
  member_id: bigint;
  user_id: bigint;
  name: string | null;
  email: string | null;
  username: string | null;
  accepted_at: string | null;
  /** Folded like AdminOrgMember.status: a non-ACTIVE user outranks the membership status. */
  status: string;
}

export interface AdminOrgDetail {
  id: bigint;
  name: string;
  slug: string;
  logo_url: string | null;
  brand_color: string | null;
  timezone: string;
  locale: string;
  currency_code: string;
  vat_rate_bps: number;
  prices_include_vat: boolean;
  business_legal_name: string | null;
  vat_id: string | null;
  billing_email: string | null;
  support_tier: string | null;
  /** ACCESS status (OrganizationStatus): ACTIVE | SUSPENDED | ARCHIVED. */
  access_status: string;
  status_reason: string | null;
  status_changed_at: string | null;
  deletion_scheduled_at: string | null;
  created_at: string;
  member_count: number;
  /** Usage against the org's limits — not `member_count`. See {@link AdminOrgQuota}. */
  quota: AdminOrgQuota;
  owner: AdminOrgOwner | null;
}

/**
 * Usage against the limits the entitlements payload carries.
 *
 * These are NOT `member_count`: that is "how many rows does this org have",
 * counting accepted members, whereas a seat is only spent by something
 * switched ON. This starter configures no limits (see `entitlements.service`), so `limit` is
 * always `null` (unlimited) and `used` stays 0 until limits are introduced.
 */
export interface AdminOrgQuota {
  users: { used: number; limit: number | null };
}


/** A minimal, read-only role row for the invite / change-role / role-filter dropdowns. */
export interface AdminOrgRole {
  id: bigint;
  name: string;
  is_system: boolean;
}

/** Bare acknowledgement returned by write/state-change endpoints (mirrors GenericOk). */
export interface GenericOk {
  ok: boolean;
}

// ── Staff ─────────────────────────────────────────────────────────────────────

export interface AdminStaffUser {
  id: bigint;
  /** Always set for staff (they are created by email), but `User.email` is nullable now. */
  email: string | null;
  name: string | null;
  /** owner | operator | finance | support — descriptive, not enforced. */
  platform_staff_role: string | null;
  is_active: boolean;
  created_at: string;
}
