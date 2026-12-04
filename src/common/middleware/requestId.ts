import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { runWithRequestContext } from '@/common/utils/requestContext';


export const requestId: RequestHandler = (req, res, next) => {
  const inbound = req.headers['x-request-id'];
  const id = (Array.isArray(inbound) ? inbound[0] : inbound) || randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  runWithRequestContext({ requestId: id }, () => next());
};
