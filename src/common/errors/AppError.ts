/**
 * Operational error hierarchy. Everything a handler `throw`s that the client
 * should see is an `AppError` subclass — the global error middleware maps it to
 * the `{ detail, code }` wire shape with the right HTTP status.
 *
 * `isOperational = true` means "expected, handled, safe to show". A bug (undefined
 * is not a function, etc.) is NOT an AppError → the handler treats it as a 500 and
 * hides internals. This is the operational-vs-programmer-error distinction.
 */
export abstract class AppError extends Error {
  abstract readonly statusCode: number;
  abstract readonly code: string;
  readonly isOperational = true;

  /**
   * Optional structured payload. For validation errors this is the FastAPI-style
   * `detail` array; for others it may carry extra machine-readable context.
   */
  readonly details?: unknown;

  /** Extra response headers (e.g. WWW-Authenticate, Retry-After). */
  readonly headers?: Record<string, string>;

  // Public so subclasses without an explicit constructor (BadRequestError, …) can
  // be `new`ed; the class stays `abstract` so AppError itself can't be instantiated.
  constructor(message: string, options?: { details?: unknown; headers?: Record<string, string> }) {
    super(message);
    this.name = this.constructor.name;
    this.details = options?.details;
    this.headers = options?.headers;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export class BadRequestError extends AppError {
  readonly statusCode = 400;
  readonly code = 'bad_request';
}

export class UnauthorizedError extends AppError {
  readonly statusCode = 401;
  readonly code = 'unauthorized';
  constructor(message = 'Not authenticated', details?: unknown) {
    // Signals the SPA to attempt a token refresh.
    super(message, { details, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
}

/**
 * 401 — the token is genuine, but the SESSION behind it is gone: signed out from
 * another device, revoked from "Active sessions", or ended by a password change.
 *
 * Deliberately distinct from `unauthorized`, which means "no/expired token — go
 * refresh". Here a refresh cannot succeed (the session row is revoked), so the SPA
 * must stop retrying, drop its tokens and say WHY it is back at the login screen.
 * `code` is the only thing it can branch on — `errorHandler` drops `details` for
 * everything except ValidationError.
 */
export class SessionRevokedError extends AppError {
  readonly statusCode = 401;
  readonly code = 'session_revoked';
  constructor(message = 'This session was signed out', details?: unknown) {
    super(message, { details, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
}

export class ForbiddenError extends AppError {
  readonly statusCode = 403;
  readonly code = 'forbidden';
  constructor(message = 'Permission denied', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 402 — RBAC passed, but the org has hit a numeric cap (e.g. `max_branches`, `max_users`).
 * This starter configures no caps (see `EntitlementsService`), so nothing throws it today; it
 * is the error a future limit check raises, and the bulk user import already maps it. The SPA's
 * global mutation-error handler special-cases 402, so this MUST stay 402, not 403.
 *
 * `details` carries `{ limit_key, limit, current }` for a precise message — remember `code` is
 * on `errorHandler`'s `DETAIL_BEARING` allowlist, since `details` is dropped by default
 * otherwise. `plan_name` is `null` when no plan is attached to the cap.
 */
export class PlanLimitExceededError extends AppError {
  readonly statusCode = 402;
  readonly code = 'limit_exceeded';
  constructor(
    message: string,
    details: { limit_key: string; limit: number; current: number; plan_name: string | null },
  ) {
    super(message, { details });
  }
}

/**
 * 403 — the caller is who they say they are, but their ORGANIZATION is locked.
 *
 * Distinct from ForbiddenError on purpose. A plain `forbidden` means "you may not do
 * this thing"; these mean "nobody in your org may do anything", which is a different
 * screen and a different support conversation. Tenant SPAs branch on the `code` to
 * render a suspended/archived state instead of bouncing to login — and `code` is the
 * ONLY thing they can branch on, because `errorHandler` drops `details` for every
 * error except ValidationError. Never fold these back into ForbiddenError.
 *
 * Thrown from OrganizationService.loadContext, so they cover every org-scoped route at
 * once. Platform staff never hit them: their JWTs carry no org_id.
 */
export class OrganizationSuspendedError extends AppError {
  readonly statusCode = 403;
  readonly code = 'organization_suspended';
  constructor(message = 'This organization is suspended', details?: unknown) {
    super(message, { details });
  }
}

/** 403 — org is archived and scheduled for purge. Terminal; only staff can restore it. */
export class OrganizationArchivedError extends AppError {
  readonly statusCode = 403;
  readonly code = 'organization_archived';
  constructor(message = 'This organization has been archived', details?: unknown) {
    super(message, { details });
  }
}

/** 403 — the org is fine, but THIS person's membership in it is not active. */
export class MembershipInactiveError extends AppError {
  readonly statusCode = 403;
  readonly code = 'membership_inactive';
  constructor(message = 'Your access to this organization has been disabled', details?: unknown) {
    super(message, { details });
  }
}

export class NotFoundError extends AppError {
  readonly statusCode = 404;
  readonly code = 'not_found';
  constructor(message = 'Resource not found', details?: unknown) {
    super(message, { details });
  }
}

export class ConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'conflict';
  constructor(message = 'Conflict', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 409 from creating or editing a sign-in identity (username / email).
 *
 * Its own class because the FIELD and the REASON have to reach the browser: the add-staff form
 * marks the offending box and, for a taken username, offers the `suggestion` as a one-tap fix.
 * A plain `ConflictError` loses `details` in `errorHandler` (outside `DETAIL_BEARING`).
 *
 *  - `taken`             another account holds this username / email
 *  - `account_exists`    the email already has a NAFRI account, so it can only be INVITED
 *                        (a password is never set on someone else's existing account)
 *  - `username_mismatch` that existing account has a different username — leave Username
 *                        empty to invite them as they are
 */
export class IdentityConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'identity_conflict';
  constructor(
    message: string,
    details: {
      field: 'email' | 'username';
      reason: 'taken' | 'account_exists' | 'username_mismatch';
      suggestion?: string | null;
    },
  ) {
    super(message, { details });
  }
}

/**
 * 403 — the caller may manage users (RBAC passed), but THIS person's sign-in details are not
 * theirs to change: the managed-account rule in `users/credentials-guard.ts`. `reason` reaches
 * the browser so the portal can say why (and point at My Account) in the viewer's language.
 */
export class CredentialsNotManagedError extends AppError {
  readonly statusCode = 403;
  readonly code = 'credentials_not_managed';
  constructor(message: string, details: { reason: string }) {
    super(message, { details });
  }
}

/**
 * 409 from Settings ▸ Language: a hard delete was asked for on a language that still has
 * translated content.
 *
 * Its own class rather than a `ConflictError` because the COUNT has to reach the browser.
 * `errorHandler` drops `details` for every code outside `DETAIL_BEARING`, so a plain conflict
 * would arrive as an unactionable "cannot delete" about work the owner cannot see. With the
 * count in `meta` the settings page can say "3,412 translations would be deleted — disable it
 * instead", which is the choice we actually want them to make.
 */
export class LanguageInUseError extends AppError {
  readonly statusCode = 409;
  readonly code = 'language_in_use';
  constructor(message: string, details: { code: string; translation_count: number }) {
    super(message, { details });
  }
}

/**
 * 409 — a staff barcode collided with `@@unique([organization_id, barcode])`.
 *
 * Its own code rather than a bare `conflict` because `code` is the ONLY thing the SPA can
 * branch on (`errorHandler` drops `details` for everything but ValidationError), and the
 * staff form needs to know WHICH field to attach the error to. Matching on the message
 * text instead would break the moment the copy is reworded or translated.
 */
export class DuplicateBarcodeError extends AppError {
  readonly statusCode = 409;
  readonly code = 'duplicate_barcode';
  constructor(message = 'This barcode is already used by another product', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 409 — a company with this TIN is already registered (BU-2 / §9.7). `details.company_id`
 * (allowlisted in `DETAIL_BEARING`) lets the registration screen offer "link to it" instead; a business of
 * another branch carries only `other_branch` (that branch's name) — branch data scope.
 */
export class DuplicateTinError extends AppError {
  readonly statusCode = 409;
  readonly code = 'duplicate_tin';
  constructor(message = 'A company with this TIN is already registered', details?: { company_id: string; deleted: boolean } | { other_branch: string | null }) {
    super(message, { details });
  }
}

/**
 * 400 — ນຳເຂົ້າ Excel: the file cannot be used. `details.reason` (allowlisted) names why, so the
 * wizard explains it in Lao: EMPTY, UNREADABLE, NO_SHEET, TOO_MANY_ROWS.
 */
export class ImportFileError extends AppError {
  readonly statusCode = 400;
  readonly code = 'import_file';
  constructor(message: string, details: { reason: 'EMPTY' | 'UNREADABLE' | 'NO_SHEET' | 'TOO_MANY_ROWS' }) {
    super(message, { details });
  }
}

/**
 * 409 — ພູມສາດ: another area already has this code, or this Lao name under the same parent.
 * `details.field` (allowlisted) tells the form which box to mark.
 */
export class GeoConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'geo_conflict';
  constructor(message: string, details: { field: 'code' | 'name_lo'; existing_id: string }) {
    super(message, { details });
  }
}

/**
 * 409 — ພູມສາດ: the area is referred to, so it cannot be deleted (`reason: 'delete'` — deactivate
 * it instead) or renamed / moved (`reason: 'locked'`). The counts let the UI say by what.
 */
export class GeoInUseError extends AppError {
  readonly statusCode = 409;
  readonly code = 'geo_in_use';
  constructor(
    message: string,
    details: {
      reason: 'delete' | 'locked';
      field?: 'name_lo' | 'parent_id';
      projects: number;
      companies: number;
      branches: number;
      children: number;
    },
  ) {
    super(message, { details });
  }
}

/** 409 — ສາຂາ: another branch already has this code. `details` name it for the form. */
export class BranchConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'branch_conflict';
  constructor(message: string, details: { field: 'code'; existing_id: string; existing_name: string }) {
    super(message, { details });
  }
}

/**
 * 409 — ສາຂາ: it is the main branch (`reason: 'main'`) or staff / companies belong to it
 * (`reason: 'used'`), so it cannot be deleted. The counts say by whom.
 */
export class BranchInUseError extends AppError {
  readonly statusCode = 409;
  readonly code = 'branch_in_use';
  constructor(message: string, details: { reason: 'main' | 'used'; members: number; companies: number }) {
    super(message, { details });
  }
}

/**
 * 400 — publishing an approval workflow that is not complete. `details.problems` lists each
 * stage (1-based `position`) and what is missing, so the editor can jump to it.
 */
export class WorkflowNotReadyError extends AppError {
  readonly statusCode = 400;
  readonly code = 'workflow_not_ready';
  constructor(details: { problems: Array<{ position: number; problem: string }> }) {
    super('Complete every stage before publishing', { details });
  }
}

/**
 * 400 — submit with required registration sections missing. `details.missing_sections`
 * (allowlisted) tells the hub which sections to highlight.
 */
export class IncompleteSectionsError extends AppError {
  readonly statusCode = 400;
  readonly code = 'incomplete_sections';
  constructor(message = 'Complete the required sections before submitting', details?: { missing_sections: string[] }) {
    super(message, { details });
  }
}

/**
 * 409 — the value collided with a SOFT-DELETED row, i.e. a record the user cannot see.
 *
 * Distinct from `conflict` because the remedy is completely different: there is nothing to
 * rename or look up, the user has to restore the record or empty the trash. Unique
 * constraints here are not partial on `deleted_at`, so a trashed row keeps owning its
 * barcode/code/email — and reporting that as a plain "already exists" sends people hunting
 * through a list that, correctly, does not contain it.
 *
 * `details` is allowlisted in `errorHandler`'s `DETAIL_BEARING` so the SPA can deep-link
 * straight to the offending row in Trash.
 */
export class TrashedRecordConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'conflict_with_trashed';
  constructor(
    message: string,
    details: {
      resource: string;
      field: string;
      value: string;
      trashed_id: string;
      trashed_label: string;
    },
  ) {
    super(message, { details });
  }
}

/** 422 — request failed schema validation. `details` carries per-field issues. */
export class ValidationError extends AppError {
  readonly statusCode = 422;
  readonly code = 'validation_error';
  constructor(message = 'One or more fields are invalid.', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 422 — the mail PROVIDER refused the message, for a reason the caller can fix.
 *
 * Distinct from a 500 on purpose. A rejection the provider itself blames on the client
 * — an unverified recipient while the SES account is sandboxed, a suppressed address, a
 * From that isn't a verified identity — is not a server bug. The request as sent can
 * never succeed, and the only person who can fix it is whoever typed the address.
 * Unmapped, it reached the SPA as a bare `internal_error`, so `/platform/email-testing`
 * reported "the server is broken" for a typo and threw away the one sentence that says
 * what to do. `infra/mail/rejection.ts` decides what qualifies.
 *
 * 422 rather than 400: the body parsed and validated fine, it is unprocessable one hop
 * downstream. Deliberately NOT a ValidationError — that class's `details` is the
 * FastAPI-style per-field array the SPA renders against form inputs, and "SES says this
 * identity is unverified" belongs to no field.
 *
 * The provider's own sentence goes in `message`, because for a 4xx that is what reaches
 * the wire as `detail` and what the SPA's toast already prints. `details` repeats it
 * machine-readably alongside the driver and recipients; `mail_rejected` is on
 * `errorHandler`'s DETAIL_BEARING allowlist so that survives instead of being dropped.
 */
export class MailRejectedError extends AppError {
  readonly statusCode = 422;
  readonly code = 'mail_rejected';
  constructor(
    message: string,
    // `provider` is a MailDriver, typed loose here on purpose: `common/` must not import
    // from `infra/`, and this hierarchy is shared by every module.
    details: { provider: string; reason: string; recipients: string[] },
  ) {
    super(message, { details });
  }
}

export class TooManyRequestsError extends AppError {
  readonly statusCode = 429;
  readonly code = 'too_many_requests';
  constructor(message = 'Too many requests', retryAfterSeconds?: number) {
    super(message, {
      details: retryAfterSeconds != null ? { retry_after_seconds: retryAfterSeconds } : undefined,
      headers: retryAfterSeconds != null ? { 'Retry-After': String(retryAfterSeconds) } : undefined,
    });
  }
}

/** 503 — a dependency (e.g. the database) is unavailable; used by readiness checks. */
export class ServiceUnavailableError extends AppError {
  readonly statusCode = 503;
  readonly code = 'service_unavailable';
  constructor(message = 'Service temporarily unavailable', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 400 — the WebAuthn challenge the client answered is gone: already redeemed, or it
 * timed out while the OS prompt was open. Not a 401, because nothing about the caller's
 * credentials was judged; the fix is to start the ceremony again, which is exactly what
 * the SPA does on this code.
 */
export class WebAuthnChallengeExpiredError extends AppError {
  readonly statusCode = 400;
  readonly code = 'webauthn_challenge_expired';
  constructor(message = 'This sign-in request expired. Please try again.', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 401 — the assertion or attestation did not verify: bad signature, an origin outside
 * the allow-list, a mismatched RP ID, or a credential we have never seen. Deliberately
 * ONE error for all of those. The distinctions matter to an attacker probing which of
 * their guesses was closest, and to nobody else.
 */
export class WebAuthnVerificationError extends AppError {
  readonly statusCode = 401;
  readonly code = 'webauthn_verification_failed';
  constructor(message = 'Biometric sign-in could not be verified', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 401 — the signature counter went backwards, which the spec says means two
 * authenticators are answering for one credential: the real device and a copy of it.
 * The credential is REJECTED but deliberately not deleted — see webauthn.service.ts,
 * where deleting would hand an attacker a way to lock the owner out by replay.
 */
export class WebAuthnCredentialClonedError extends AppError {
  readonly statusCode = 401;
  readonly code = 'webauthn_credential_cloned';
  constructor(message = 'This device could not be verified. Please sign in with your password.', details?: unknown) {
    super(message, { details });
  }
}

/**
 * 409 — this authenticator is already enrolled for this account. Reached when a client
 * ignores `excludeCredentials`; browsers that honour it raise InvalidStateError instead
 * and never reach the server.
 */
export class WebAuthnCredentialExistsError extends AppError {
  readonly statusCode = 409;
  readonly code = 'webauthn_credential_exists';
  constructor(message = 'This device is already set up for biometric sign-in', details?: unknown) {
    super(message, { details });
  }
}
