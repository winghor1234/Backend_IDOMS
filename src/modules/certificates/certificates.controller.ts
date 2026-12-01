import type { Request, Response } from 'express';
import { idOf } from '@/common/http/params';
import { certificateService } from '@/modules/certificates/certificate.service';
import type { ListCertificatesQuery } from '@/modules/certificates/certificate.schema';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;
const userOf = (req: Request): bigint => req.authContext!.user.id;

export const certificatesController = {
  /** GET /certificates */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.list(orgOf(req), req.query as unknown as ListCertificatesQuery));
  },

  /** GET /certificates/ready — closed obligations still without a certificate. */
  async ready(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.ready(orgOf(req)));
  },

  /** GET /certificates/summary */
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.summary(orgOf(req)));
  },

  /** GET /certificates/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /certificates — prepare one for a closed obligation. */
  async issue(req: Request, res: Response): Promise<void> {
    res.status(201).json(await certificateService.issue(orgOf(req), userOf(req), BigInt(req.body.obligation_id)));
  },

  /** POST /certificates/:id/sign */
  async sign(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.sign(orgOf(req), userOf(req), idOf(req, 'id')));
  },

  /** POST /certificates/:id/revoke */
  async revoke(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.revoke(orgOf(req), userOf(req), idOf(req, 'id'), req.body.reason));
  },

  /** GET /public/certificates/:token — no login; the QR code points here. */
  async verify(req: Request, res: Response): Promise<void> {
    res.json(await certificateService.verify(String(req.params.token)));
  },
};
