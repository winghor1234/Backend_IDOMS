import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { UnauthorizedError } from '@/common/errors';
import { clearRefreshCookie, readRefreshToken, setRefreshCookie } from '@/common/utils/cookies';
import { requestMeta as meta } from '@/common/utils/request-meta';
import { authService } from '@/modules/auth/auth.service';
import { webauthnService } from '@/modules/auth/webauthn/webauthn.service';
import type { IssuedPlatformTokens, IssuedTokens } from '@/modules/auth/auth.types';

/**
 * Controllers do HTTP only: read the request, call the service, shape the response.
 *
 * `setRefreshCookie` takes the session's cookie lifetime on the four SIGN-IN routes, which
 * are the ones that honour "Keep me signed in". `register` and `acceptInvite` deliberately
 * stay two-argument: they have no such control, so they keep the global window unchanged.
 */

/** The standard bearer token envelope shared by login / loginMfa / refresh-adjacent routes. */
function tokenPair(t: IssuedTokens) {
  return {
    access_token: t.accessToken,
    refresh_token: t.refreshToken,
    token_type: 'bearer' as const,
    expires_in: t.expiresIn,
  };
}

/** Bearer envelope plus the staff identity the platform console renders without a round-trip. */
function platformTokenPair(t: IssuedPlatformTokens) {
  return {
    ...tokenPair(t),
    user_id: t.userId,
    email: t.email,
    username: t.username,
    name: t.name,
    platform_staff_role: t.platformStaffRole,
  };
}

export const authController = {
  async register(req: Request, res: Response): Promise<void> {
    const r = await authService.register(req.body, meta(req));
    setRefreshCookie(res, r.refreshToken);
    res.status(201).json({
      user_id: r.userId,
      email: r.email,
      access_token: r.accessToken,
      refresh_token: r.refreshToken,
      token_type: 'bearer',
      expires_in: r.expiresIn,
    });
  },

  async login(req: Request, res: Response): Promise<void> {
    const r = await authService.login(req.body, meta(req));
    if (r.mfaRequired) {
      res.json({ mfa_required: true, mfa_token: r.challenge.mfaToken });
      return;
    }
    setRefreshCookie(res, r.tokens.refreshToken, r.tokens.cookieMaxAgeMs);
    res.json(tokenPair(r.tokens));
  },

  /** Second step of a 2FA sign-in: exchange the challenge token + code for a session. */
  async loginMfa(req: Request, res: Response): Promise<void> {
    const tokens = await authService.loginMfa(req.body, meta(req));
    setRefreshCookie(res, tokens.refreshToken, tokens.cookieMaxAgeMs);
    res.json(tokenPair(tokens));
  },

  async platformLogin(req: Request, res: Response): Promise<void> {
    const r = await authService.platformLogin(req.body, meta(req));
    if (r.mfaRequired) {
      res.json({ mfa_required: true, mfa_token: r.challenge.mfaToken });
      return;
    }
    setRefreshCookie(res, r.tokens.refreshToken, r.tokens.cookieMaxAgeMs);
    res.json(platformTokenPair(r.tokens));
  },

  async platformLoginMfa(req: Request, res: Response): Promise<void> {
    const tokens = await authService.platformLoginMfa(req.body, meta(req));
    setRefreshCookie(res, tokens.refreshToken, tokens.cookieMaxAgeMs);
    res.json(platformTokenPair(tokens));
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const token = readRefreshToken(req, req.body?.refresh_token);
    if (!token) throw new UnauthorizedError('Missing refresh token');
    const r = await authService.refresh(token, meta(req));
    res.json({ access_token: r.accessToken, token_type: 'bearer', expires_in: r.expiresIn });
  },

  async logout(req: Request, res: Response): Promise<void> {
    await authService.logout(readRefreshToken(req, req.body?.refresh_token));
    clearRefreshCookie(res);
    res.json({ ok: true });
  },

  // `authGuard` only, so no org context: the token's org goes down for the audit row.
  async logoutAll(req: Request, res: Response): Promise<void> {
    const { userId, orgId } = req.auth!;
    const revokedCount = await authService.logoutAll(userId, orgId);
    res.json({ revoked_count: revokedCount });
  },

  async forgotPassword(req: Request, res: Response): Promise<void> {
    await authService.forgotPassword(req.body);
    res.json({ ok: true });
  },

  async resetPassword(req: Request, res: Response): Promise<void> {
    await authService.resetPassword(req.body);
    res.json({ ok: true });
  },

  async acceptInvite(req: Request, res: Response): Promise<void> {
    const r = await authService.acceptInvite(req.body, meta(req));
    setRefreshCookie(res, r.refreshToken);
    res.status(201).json({
      access_token: r.accessToken,
      refresh_token: r.refreshToken,
      token_type: 'bearer',
      expires_in: r.expiresIn,
      // The sign-in ID the person will type next time. For an account created with a
      // username and no email this is the ONLY place they learn it besides the admin.
      username: r.username,
    });
  },

  async listSessions(req: Request, res: Response): Promise<void> {
    res.json(await authService.listSessions(req.auth!.userId));
  },

  async revokeSession(req: Request, res: Response): Promise<void> {
    await authService.revokeSession(req.auth!.userId, idOf(req, 'id'));
    res.json({ ok: true });
  },

  // ── Biometric sign-in (WebAuthn) ──────────────────────────────────────────
  //
  // Enrolment runs behind `authGuard` — a passkey is added to an account that already
  // exists, never used to create one. Sign-in is public, and its 401s are about the
  // assertion rather than the caller's session, which is why the SPAs list these paths
  // as auth-handshake URLs and show the error in the form instead of signing out.

  async webauthnRegisterOptions(req: Request, res: Response): Promise<void> {
    res.json(await webauthnService.registrationOptions(req.auth!.userId));
  },

  async webauthnRegisterVerify(req: Request, res: Response): Promise<void> {
    const credential = await webauthnService.verifyRegistration(
      req.auth!.userId,
      req.body.response,
      req.body.device_name,
      meta(req),
    );
    res.status(201).json(credential);
  },

  async webauthnLoginOptions(req: Request, res: Response): Promise<void> {
    res.json(await webauthnService.authenticationOptions(req.body.identifier));
  },

  async webauthnLoginVerify(req: Request, res: Response): Promise<void> {
    const tokens = await authService.webauthnLogin(req.body, meta(req));
    setRefreshCookie(res, tokens.refreshToken, tokens.cookieMaxAgeMs);
    res.json(tokenPair(tokens));
  },

  async webauthnCredentials(req: Request, res: Response): Promise<void> {
    res.json({ items: await webauthnService.listCredentials(req.auth!.userId) });
  },

  async webauthnDeleteCredential(req: Request, res: Response): Promise<void> {
    await webauthnService.deleteCredential(req.auth!.userId, idOf(req, 'id'));
    res.json({ ok: true });
  },
};
