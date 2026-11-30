/** Cross-cutting constants. Import these instead of sprinkling magic strings. */

export const API_PREFIX = '/api/v1';

/** JWT `type` claim discriminators — a token minted for one purpose can never be
 *  replayed as another. Values are wire-compatible with the FastAPI reference. */
export const TokenType = {
  ACCESS: 'access',
  REFRESH: 'refresh',
  /** Short-lived challenge minted between password check and 2FA code entry. */
  MFA: 'mfa',
} as const;
export type TokenType = (typeof TokenType)[keyof typeof TokenType];

/**
 * How long an invitation grant (`OrganizationMember.invitation_token_hash` /
 * `invitation_expires_at`) stays redeemable — shared by all three issue paths (tenant
 * staff, platform-console org-member, platform-console org-owner) and by the
 * email-testing console's preview, so the number shown to a staffer previewing a
 * template can never drift from what the token itself actually enforces.
 */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Access-lifecycle enums, re-exported from the generated Prisma client so the schema
 * stays their single source of truth. They were previously hand-written here, back when
 * status really was a bare String column; all three are real Prisma enums now, and a
 * second copy would be free to drift from the database.
 *
 * The three are separate AXES, not alternatives — `OrganizationService.loadContext`
 * checks all of them and every one must be ACTIVE for a request to proceed:
 *
 *   OrganizationStatus — the whole tenant   (staff suspends/archives a customer)
 *   MemberStatus       — one person in ONE org (org admin or staff)
 *   UserStatus         — the person platform-wide (staff bans them everywhere)
 *
 * Import from here rather than from `@/generated/prisma/enums` so call sites keep one
 * conventional path.
 */
export { MemberStatus, OrganizationStatus, UserStatus } from '@/generated/prisma/enums';
