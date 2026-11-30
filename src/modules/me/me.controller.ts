import type { Request, Response } from 'express';
import { env } from '@/config/env';
import { BadRequestError } from '@/common/errors';
import { idOf } from '@/common/http/params';
import { meService } from '@/modules/me/me.service';
import { mfaService } from '@/modules/me/mfa.service';
import type { ListSessionsQuery } from '@/modules/me/me.schema';

/**
 * The request Origin, but only if it is an ALLOWED one — else null so the service
 * falls back to a configured base URL. A raw Origin must never be trusted as an email
 * link target (that would let a caller point the verification link anywhere).
 */
function allowedOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  return typeof origin === 'string' && env.ALLOWED_ORIGINS.includes(origin) ? origin : null;
}

/**
 * Every route here runs `authGuard` only, so no org context is ever loaded. The handlers that
 * change the account pass the token's `orgId` down instead: it is the org whose Activity the
 * change is recorded in (see `me.audit.ts`).
 */
export const meController = {
  async getMe(req: Request, res: Response): Promise<void> {
    const { userId, orgId } = req.auth!;
    res.json(await meService.getMe(userId, orgId));
  },

  // ── Profile ────────────────────────────────────────────────────────────────

  async updateProfile(req: Request, res: Response): Promise<void> {
    res.json(await meService.updateProfile(req.auth!.userId, req.body));
  },

  // ── Avatar ───────────────────────────────────────────────────────────────

  async uploadAvatar(req: Request, res: Response): Promise<void> {
    if (!req.file) throw new BadRequestError('No file uploaded (expected multipart field "file")');
    res.json(await meService.uploadAvatar(req.auth!.userId, req.file));
  },

  async deleteAvatar(req: Request, res: Response): Promise<void> {
    res.json(await meService.deleteAvatar(req.auth!.userId));
  },

  // ── Password ───────────────────────────────────────────────────────────────

  async changePassword(req: Request, res: Response): Promise<void> {
    const { userId, orgId, sid } = req.auth!;
    res.json(await meService.changePassword(userId, orgId, sid ?? null, req.body));
  },

  // ── Sign-in details ─────────────────────────────────────────────────────

  async changeUsername(req: Request, res: Response): Promise<void> {
    res.json(await meService.changeUsername(req.auth!.userId, req.auth!.orgId, req.body));
  },

  async removeEmail(req: Request, res: Response): Promise<void> {
    res.json(await meService.removeEmail(req.auth!.userId, req.auth!.orgId, req.body));
  },

  // ── Email change (staged) ────────────────────────────────────────────────

  async requestEmailChange(req: Request, res: Response): Promise<void> {
    const { userId, orgId } = req.auth!;
    await meService.requestEmailChange(userId, orgId, req.body, allowedOrigin(req));
    // 202: staged, not yet effective — the new inbox must confirm.
    res.status(202).json({ status: 'pending' });
  },

  async verifyEmailChange(req: Request, res: Response): Promise<void> {
    res.json(await meService.verifyEmailChange(req.body.token));
  },

  async cancelEmailChange(req: Request, res: Response): Promise<void> {
    await meService.cancelEmailChange(req.auth!.userId, req.auth!.orgId);
    res.status(204).send();
  },

  // ── Preferences ─────────────────────────────────────────────────────────

  async getPreferences(req: Request, res: Response): Promise<void> {
    res.json(await meService.getPreferences(req.auth!.userId));
  },

  async updatePreferences(req: Request, res: Response): Promise<void> {
    res.json(await meService.updatePreferences(req.auth!.userId, req.auth!.orgId, req.body));
  },

  // ── Security: sessions ─────────────────────────────────────────────────────

  async listSessions(req: Request, res: Response): Promise<void> {
    const { status, limit } = req.query as unknown as ListSessionsQuery;
    res.json(await meService.listSessions(req.auth!.userId, req.auth!.sid ?? null, { status, limit }));
  },

  async getSession(req: Request, res: Response): Promise<void> {
    res.json(await meService.getSession(req.auth!.userId, idOf(req, 'id'), req.auth!.sid ?? null));
  },

  async revokeSession(req: Request, res: Response): Promise<void> {
    await meService.revokeSession(req.auth!.userId, req.auth!.orgId, idOf(req, 'id'), req.auth!.sid ?? null);
    res.status(204).send();
  },

  async revokeOtherSessions(req: Request, res: Response): Promise<void> {
    const revoked_sessions = await meService.revokeOtherSessions(
      req.auth!.userId,
      req.auth!.orgId,
      req.auth!.sid ?? null,
    );
    res.json({ revoked_sessions });
  },

  // ── Security: API keys ─────────────────────────────────────────────────────

  async listApiKeys(req: Request, res: Response): Promise<void> {
    res.json(await meService.listApiKeys(req.auth!.userId, req.auth!.orgId));
  },

  async createApiKey(req: Request, res: Response): Promise<void> {
    res.status(201).json(await meService.createApiKey(req.auth!.userId, req.auth!.orgId, req.body));
  },

  async revokeApiKey(req: Request, res: Response): Promise<void> {
    await meService.revokeApiKey(req.auth!.userId, req.auth!.orgId, idOf(req, 'id'));
    res.status(204).send();
  },

  // ── Security: two-factor auth (TOTP) ─────────────────────────────────────────

  async mfaStatus(req: Request, res: Response): Promise<void> {
    res.json(await mfaService.getStatus(req.auth!.userId));
  },

  async mfaEnroll(req: Request, res: Response): Promise<void> {
    res.json(await mfaService.enroll(req.auth!.userId));
  },

  async mfaVerify(req: Request, res: Response): Promise<void> {
    res.json(await mfaService.verify(req.auth!.userId, req.auth!.orgId, req.body.code));
  },

  async mfaDisable(req: Request, res: Response): Promise<void> {
    await mfaService.disable(req.auth!.userId, req.auth!.orgId, req.body.password);
    res.json({ ok: true });
  },

  async mfaRegenerateRecoveryCodes(req: Request, res: Response): Promise<void> {
    const recovery_codes = await mfaService.regenerateRecoveryCodes(
      req.auth!.userId,
      req.auth!.orgId,
      req.body.password,
    );
    res.json({ recovery_codes });
  },
};
