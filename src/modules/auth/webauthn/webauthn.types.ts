import type { AuthenticatorTransportFuture } from '@simplewebauthn/server';

/** One registered passkey, as the Security screen renders it. */
export interface WebAuthnCredentialView {
  id: string;
  device_name: string;
  /** How the authenticator is reachable — 'internal' is the on-device biometric case. */
  transports: AuthenticatorTransportFuture[];
  /** True when the passkey is synced to a provider, so losing the device doesn't lose it. */
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
}

export interface WebAuthnCredentialList {
  items: WebAuthnCredentialView[];
}

/** The user a verified assertion resolved to, in the shape `issueSession` needs. */
export interface WebAuthnVerifiedUser {
  id: bigint;
  name: string | null;
  email: string | null;
  username: string | null;
  organizationId: bigint | null;
}
