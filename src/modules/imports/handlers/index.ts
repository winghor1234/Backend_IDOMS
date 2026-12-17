import type { ImportType } from '@/generated/prisma/client';
import { companyHandler } from '@/modules/imports/handlers/company.handler';
import type { ImportHandler } from '@/modules/imports/handlers/handler';
import { paymentHandler } from '@/modules/imports/handlers/payment.handler';
import { roundHandler } from '@/modules/imports/handlers/round.handler';

// Each handler resolves its own value type; the service only passes it from check() to commit().
export const HANDLERS: Record<ImportType, ImportHandler<unknown>> = {
  COMPANY: companyHandler as ImportHandler<unknown>,
  REPORT_ROUND: roundHandler as ImportHandler<unknown>,
  PAYMENT: paymentHandler as ImportHandler<unknown>,
};

/** Which module's data an import changes (live refresh of its screens). */
export const TYPE_AREA: Record<ImportType, string> = {
  COMPANY: 'projects',
  REPORT_ROUND: 'obligations',
  PAYMENT: 'payments',
};
