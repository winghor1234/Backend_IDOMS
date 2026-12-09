import type { Request, Response } from 'express';
import { can, ensureAuthContext } from '@/access';
import { idOf } from '@/common/http/params';
import { setRefreshCookie } from '@/common/utils/cookies';
import { requestMeta as meta } from '@/common/utils/request-meta';
import type { RawRow } from '@/common/excel/types';
import { ok } from '@/common/http/envelope';
import { usersImportService } from '@/modules/users/users.import.service';
import type { CredentialsActor } from '@/modules/users/credentials-guard';
import type {
  BadgeGenerateInput,
  ListUsersQuery,
  SetPasswordInput,
  UserImportBody,
  UserImportPreviewBody,
  UsernameAvailableQuery,
} from '@/modules/users/users.schema';
import { usersService } from '@/modules/users/users.service';

/** RBAC guards have already populated req.authContext by the time we run. */

/** Who is acting, for the managed-account rule (`users/credentials-guard.ts`). */
const actorOf = (req: Request): CredentialsActor => ({
  userId: req.auth!.userId,
  isOwner: req.authContext!.membership.is_owner,
});

/**
 * `platform.users.barcode`, resolved once per request for the import. `requireBarcodeWrite` is
 * route middleware keyed on ONE body barcode; an import carries a hundred, so the decision is
 * handed to the row evaluator instead.
 */
async function canWriteBarcode(req: Request): Promise<boolean> {
  const ctx = await ensureAuthContext(req);
  return (await can({ ctx, permission: 'platform.users.barcode' })).allowed;
}

/** Normalize a JSON cell (string | number | null) to the trimmed string the row parser expects. */
const toCell = (value: unknown): string => (value == null ? '' : String(value).trim());

/**
 * The posted rows as the import runner's `RawRow`s, shared by the preview and the commit so the two
 * cannot read the same file differently.
 *
 * `row_number` is DERIVED here (`offset + index + 2`, the header being row 1) and never read from
 * the client: a client-supplied number could point a failure at someone else's row, and without the
 * offset every chunk after the first would restart its numbering at 2.
 */
export const toRawRows = (rows: UserImportBody['rows'], offset = 0): RawRow[] =>
  rows.map((row, index) => ({
    row_number: offset + index + 2,
    values: {
      email: toCell(row.email),
      name: toCell(row.name),
      role: toCell(row.role),
      staff_id: toCell(row.staff_id),
      staff_title: toCell(row.staff_title),
      staff_note: toCell(row.staff_note),
      barcode: toCell(row.barcode),
    },
  }));

export const usersController = {
  async list(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await usersService.list(orgId, req.query as unknown as ListUsersQuery, actorOf(req)));
  },

  async stats(req: Request, res: Response): Promise<void> {
    res.json(await usersService.stats(req.authContext!.organization.id));
  },

  async get(req: Request, res: Response): Promise<void> {
    res.json(await usersService.get(req.authContext!.organization.id, idOf(req, 'id'), actorOf(req)));
  },

  /** GET '/username-available?username=' — the Add staff form's live check. */
  async usernameAvailable(req: Request, res: Response): Promise<void> {
    const { username } = req.query as unknown as UsernameAvailableQuery;
    res.json(await usersService.usernameAvailability(username, req.authContext!.organization.slug));
  },

  /** Shared by POST '/' (kept for the e2e test) and POST '/invite'. */
  async invite(req: Request, res: Response): Promise<void> {
    const issued = await usersService.invite(req.authContext!.organization.id, req.auth!.userId, req.body);
    res.status(201).json(issued);
  },

  // ── Excel import (JSON rows; the .xlsx is parsed + templated in the browser) ──
  //
  // ⚠ These two are the ONLY handlers in this file that return the `{ success, message, data }`
  // envelope; every other one returns bare JSON. That is deliberate — all nine sibling importers
  // use the envelope and the frontend's shared import kernel is written against it, so matching
  // the file would have made this the one importer with a different response shape.

  /** Dry run over the whole file — read-only, and the same guard as the commit it predicts. */
  async importPreview(req: Request, res: Response): Promise<void> {
    const { rows } = req.body as UserImportPreviewBody;
    const preview = await usersImportService.preview(
      req.authContext!.organization.id,
      req.auth!.userId,
      toRawRows(rows),
      await canWriteBarcode(req),
    );
    res.json(ok(preview, `Checked ${preview.summary.total} rows`));
  },

  /** Commit ONE CHUNK. Stateless — the client drives the chunking and folds the results. */
  async import(req: Request, res: Response): Promise<void> {
    const { rows, row_offset, send_invites } = req.body as UserImportBody;
    const result = await usersImportService.commitRows(
      req.authContext!.organization.id,
      req.auth!.userId,
      toRawRows(rows, row_offset),
      await canWriteBarcode(req),
      send_invites,
    );
    res.json(
      ok(result, `Invited ${result.created_count}, updated ${result.updated_count}, ${result.failed_count} failed`),
    );
  },

  async update(req: Request, res: Response): Promise<void> {
    res.json(
      await usersService.update(req.authContext!.organization.id, idOf(req, 'id'), req.body, actorOf(req)),
    );
  },

  /** POST '/:id/set-password' — an admin sets a managed member's password. */
  async setPassword(req: Request, res: Response): Promise<void> {
    res.json(
      await usersService.setPassword(
        req.authContext!.organization.id,
        idOf(req, 'id'),
        req.body as SetPasswordInput,
        actorOf(req),
      ),
    );
  },

  async remove(req: Request, res: Response): Promise<void> {
    await usersService.remove(req.authContext!.organization.id, idOf(req, 'id'), req.auth!.userId);
    res.status(204).send();
  },

  /** POST '/:id/resend-invite' — :id is the MEMBERSHIP id. */
  async resendInvite(req: Request, res: Response): Promise<void> {
    res.status(201).json(await usersService.resendInvite(req.authContext!.organization.id, idOf(req, 'id')));
  },

  /** POST '/resend-invite' — body { member_id, send_email? }. */
  async resendInviteByBody(req: Request, res: Response): Promise<void> {
    res
      .status(201)
      .json(
        await usersService.resendInvite(
          req.authContext!.organization.id,
          req.body.member_id,
          req.body.send_email ?? true,
        ),
      );
  },

  /**
   * POST '/accept-invite' — public; auto-logs the invitee in (token-pair response). `username`
   * lets the page hand off to a login form that already has it filled in — for a username-only
   * account it is the one thing they must remember, and nobody has told them yet.
   */
  async acceptInvite(req: Request, res: Response): Promise<void> {
    const tokens = await usersService.acceptInvite(req.body, meta(req));
    setRefreshCookie(res, tokens.refreshToken);
    res.status(201).json({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      token_type: 'bearer',
      expires_in: tokens.expiresIn,
      username: tokens.username,
    });
  },

  async updateProfile(req: Request, res: Response): Promise<void> {
    res.json(
      await usersService.updateProfile(req.authContext!.organization.id, idOf(req, 'id'), req.body, actorOf(req)),
    );
  },

  async assignRole(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await usersService.assignRole(orgId, idOf(req, 'id'), req.auth!.userId, req.body, actorOf(req)));
  },

  async deactivate(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await usersService.deactivate(orgId, idOf(req, 'id'), actorOf(req)));
  },

  async activate(req: Request, res: Response): Promise<void> {
    res.json(await usersService.activate(req.authContext!.organization.id, idOf(req, 'id'), actorOf(req)));
  },

  /** POST '/:id/status' — org-scoped activate / deactivate / suspend (with reason). */
  async setStatus(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await usersService.setStatus(orgId, idOf(req, 'id'), req.auth!.userId, req.body, actorOf(req)));
  },

  /** POST '/:id/reset-mfa' — clear a member's two-factor enrollment. */
  async listSessions(req: Request, res: Response): Promise<void> {
    res.json(await usersService.listSessions(req.authContext!.organization.id, idOf(req, 'id')));
  },

  async revokeSession(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    await usersService.revokeSession(orgId, idOf(req, 'id'), idOf(req, 'sessionId'), actorOf(req));
    res.status(204).send();
  },

  async resetMfa(req: Request, res: Response): Promise<void> {
    const orgId = req.authContext!.organization.id;
    res.json(await usersService.resetMfa(orgId, idOf(req, 'id'), actorOf(req)));
  },

  /**
   * POST '/:id/send-password-reset' — issue a reset link. Emailed to the person when they have
   * an email; returned to copy only when the admin manages their account.
   */
  async sendPasswordReset(req: Request, res: Response): Promise<void> {
    res.json(
      await usersService.sendPasswordReset(req.authContext!.organization.id, idOf(req, 'id'), actorOf(req)),
    );
  },

  /** GET '/:id/badge' — 404 until a badge has been generated. */
  async getBadge(req: Request, res: Response): Promise<void> {
    res.json(await usersService.getBadge(req.authContext!.organization.id, idOf(req, 'id')));
  },

  /** POST '/:id/badge' — mint (or re-mint) the badge. */
  async generateBadge(req: Request, res: Response): Promise<void> {
    res.json(
      await usersService.generateBadge(
        req.authContext!.organization.id,
        idOf(req, 'id'),
        req.body as BadgeGenerateInput,
      ),
    );
  },

  /** POST '/:id/badge/regenerate' — rotate the token only. */
  async regenerateBadge(req: Request, res: Response): Promise<void> {
    res.json(await usersService.regenerateBadge(req.authContext!.organization.id, idOf(req, 'id')));
  },
};
