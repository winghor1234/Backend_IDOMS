/** Cross-cutting constants. Import these instead of sprinkling magic strings. */

export const API_PREFIX = '/api/v1';

export const TokenType = {
  ACCESS: 'access',
  REFRESH: 'refresh',
  /** Short-lived challenge minted between password check and 2FA code entry. */
  MFA: 'mfa',
} as const;
export type TokenType = (typeof TokenType)[keyof typeof TokenType];

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export { MemberStatus, OrganizationStatus, UserStatus } from '@/generated/prisma/enums';
