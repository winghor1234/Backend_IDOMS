import type { ImportType } from '@/generated/prisma/client';

/** One system field a spreadsheet column can fill. `label` = the Lao header of the template / reports. */
export interface FieldDef {
  key: string;
  label: string;
  required: boolean;
  /** Other header names that map to it automatically (compared after `normalizeHeader`). */
  aliases: string[];
}

const f = (key: string, label: string, required: boolean, aliases: string[] = []): FieldDef => ({ key, label, required, aliases });

const TIN = f('tin', 'TIN', true, ['ເລກ tin', 'ເລກປະຈຳຕົວຜູ້ເສຍອາກອນ', 'tax id']);
const NOTE = f('note', 'ໝາຍເຫດ', false, ['remark', 'note']);

/** The columns of each import type, in the design's order (`Imp` defs). */
export const FIELDS: Record<ImportType, FieldDef[]> = {
  COMPANY: [
    f('name', 'ຊື່ທຸລະກິດ', true, ['ຊື່ບໍລິສັດ', 'ຊື່', 'name', 'company', 'company name']),
    TIN,
    f('sector', 'ຂະແໜງການ', true, ['ຂະແໜງ', 'sector']),
    f('province', 'ແຂວງ', true, ['province']),
    f('district', 'ເມືອງ', true, ['district']),
    f('phone', 'ເບີໂທ', false, ['ໂທລະສັບ', 'phone', 'tel']),
    f('email', 'ອີເມວ', false, ['email', 'e-mail']),
  ],
  REPORT_ROUND: [
    TIN,
    f('year', 'ປີ', true, ['year']),
    f('cycle', 'ຮອບລາຍງານ', true, ['ຮອບ', 'cycle', 'period']),
    f('start', 'ວັນເລີ່ມ', true, ['ເລີ່ມ', 'start']),
    f('end', 'ວັນສິ້ນສຸດ', true, ['ສິ້ນສຸດ', 'end']),
    f('due', 'ກຳນົດສົ່ງ', true, ['ກຳນົດ', 'due', 'due date']),
    NOTE,
    // Not in the design: only needed when the company has several projects.
    f('project_code', 'ລະຫັດໂຄງການ', false, ['ໂຄງການ', 'project', 'project code']),
  ],
  PAYMENT: [
    f('obligation_code', 'ເລກພັນທະ', true, ['ລະຫັດພັນທະ', 'obligation', 'obligation code']),
    TIN,
    f('amount', 'ຍອດຊຳລະ', true, ['ຈຳນວນເງິນ', 'ຍອດ', 'amount']),
    f('paid_on', 'ວັນທີຊຳລະ', true, ['ວັນທີ', 'date', 'paid date']),
    f('bank', 'ທະນາຄານ', false, ['bank']),
    f('reference', 'ເລກອ້າງອີງ', true, ['ref', 'reference', 'ເລກອ້າງອີງທະນາຄານ']),
    NOTE,
  ],
};

/** Dashboard order of the type cards. */
export const IMPORT_TYPES = ['COMPANY', 'REPORT_ROUND', 'PAYMENT'] as const satisfies readonly ImportType[];

export const fieldsOf = (type: ImportType): FieldDef[] => FIELDS[type];

/**
 * Each type also needs the permission of the records it writes. A finance officer may import
 * payments; segregation still holds — the importer becomes the recorder and cannot verify them.
 */
export const TYPE_PERMISSIONS: Record<ImportType, readonly string[]> = {
  COMPANY: ['projects.manage'],
  REPORT_ROUND: ['obligations.manage'],
  PAYMENT: ['payments.record', 'payments.verify'],
};

export const TYPE_LO: Record<ImportType, string> = {
  COMPANY: 'ຂໍ້ມູນທຸລະກິດ',
  REPORT_ROUND: 'ຂໍ້ມູນຮອບລາຍງານ',
  PAYMENT: 'ຂໍ້ມູນການຊຳລະພັນທະ',
};
