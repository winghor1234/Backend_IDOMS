import type { ImportResult } from '@/generated/prisma/client';
import type { ImportErrorCode } from '@/modules/imports/import.rules';

/** Lao wording for the Excel files (template notes, error report); the screens translate the codes themselves. */
export const ERROR_LO: Record<ImportErrorCode, string> = {
  REQUIRED: 'ຊ່ອງບັງຄັບວ່າງຢູ່',
  TOO_LONG: 'ຂໍ້ຄວາມຍາວເກີນໄປ',
  BAD_TIN: 'TIN ບໍ່ຖືກຮູບແບບ',
  BAD_SECTOR: 'ບໍ່ພົບຂະແໜງການນີ້',
  NO_PROVINCE: 'ບໍ່ພົບແຂວງນີ້ໃນທະບຽນພູມສາດ',
  NO_DISTRICT: 'ບໍ່ພົບເມືອງນີ້ໃນແຂວງທີ່ເລືອກ',
  BAD_PHONE: 'ເບີໂທບໍ່ຖືກຮູບແບບ',
  BAD_EMAIL: 'ອີເມວບໍ່ຖືກຮູບແບບ',
  DUP_IN_FILE: 'ຊ້ຳກັບແຖວອື່ນໃນໄຟລ໌',
  BAD_NUMBER: 'ຍອດຕ້ອງເປັນຕົວເລກເທົ່ານັ້ນ',
  BAD_DATE: 'ວັນທີບໍ່ຖືກຕ້ອງ (ວວ/ດດ/ປປປປ)',
  FUTURE_DATE: 'ວັນທີຢູ່ໃນອະນາຄົດ',
  BAD_BANK: 'ບໍ່ພົບທະນາຄານນີ້',
  NO_OBLIGATION: 'ບໍ່ພົບເລກພັນທະນີ້',
  TIN_MISMATCH: 'TIN ບໍ່ກົງກັບພັນທະ',
  NOT_PAYABLE: 'ພັນທະນີ້ບັນທຶກການຊຳລະບໍ່ໄດ້ໃນຕອນນີ້',
  PENDING_REQUEST: 'ພັນທະມີຄຳຮ້ອງລໍຖ້າອະນຸມັດ',
  OVER_BALANCE: 'ຍອດເກີນຍອດຄ້າງ',
  NO_COMPANY: 'ບໍ່ພົບໜ່ວຍທຸລະກິດທີ່ມີ TIN ນີ້',
  MANY_PROJECTS: 'ໜ່ວຍທຸລະກິດມີຫຼາຍໂຄງການ — ໃສ່ລະຫັດໂຄງການ',
  NO_PROJECT: 'ບໍ່ພົບໂຄງການ',
  PROJECT_NOT_ACTIVE: 'ໂຄງການຍັງບໍ່ໄດ້ຮັບອະນຸມັດ',
  BAD_YEAR: 'ປີບໍ່ຖືກຕ້ອງ',
  BAD_CYCLE: 'ຮອບຕ້ອງເປັນ Q1–Q4, ປະຈຳປີ ຫຼື M1–M12',
  CYCLE_MISMATCH: 'ຮອບບໍ່ກົງກັບຄວາມຖີ່ການຊຳລະຂອງໜ່ວຍທຸລະກິດ',
  PERIOD_MISMATCH: 'ວັນທີບໍ່ກົງກັບຮອບ',
  DUE_BEFORE_START: 'ກຳນົດສົ່ງກ່ອນວັນເລີ່ມ',
  NO_AMOUNT: 'ໜ່ວຍທຸລະກິດຍັງບໍ່ໄດ້ກຳນົດຍອດພັນທະ',
  OTHER_BRANCH: 'ໜ່ວຍທຸລະກິດນີ້ຢູ່ສາຂາອື່ນ',
  ANCHORED_CYCLES: 'ໂຄງການນີ້ນັບງວດຕາມວັນເລີ່ມ, ບໍ່ແມ່ນຮອບຕາມປະຕິທິນ',
};

/** Format notes of the template's second sheet. */
export const FIELD_NOTE_LO: Record<string, string> = {
  tin: 'ເລກປະຈຳຕົວຜູ້ເສຍອາກອນ ເຊັ່ນ 0100-123456',
  sector: 'ພະລັງງານ, ບໍ່ແຮ່, ໂຮງງານ, ກະສິກຳ ຫຼື ອື່ນໆ',
  province: 'ຊື່ແຂວງຕາມທະບຽນພູມສາດ',
  district: 'ຊື່ເມືອງໃນແຂວງນັ້ນ',
  phone: 'ເຊັ່ນ 020 5555 1234',
  year: 'ເຊັ່ນ 2027',
  cycle: 'Q1–Q4, ປະຈຳປີ ຫຼື M1–M12 ຕາມຄວາມຖີ່ການຊຳລະ',
  start: 'ວວ/ດດ/ປປປປ — ວັນທຳອິດຂອງຮອບ',
  end: 'ວວ/ດດ/ປປປປ — ວັນສຸດທ້າຍຂອງຮອບ',
  due: 'ວວ/ດດ/ປປປປ',
  project_code: 'ໃສ່ເມື່ອໜ່ວຍທຸລະກິດມີຫຼາຍໂຄງການ ເຊັ່ນ PRJ-0001',
  obligation_code: 'ເຊັ່ນ OB-2612-0005',
  amount: 'ກີບ ເປັນຕົວເລກ ເຊັ່ນ 22,400,000',
  paid_on: 'ວວ/ດດ/ປປປປ',
  bank: 'BCEL, LDB, ST BANK ຫຼື JDB',
  reference: 'ເລກອ້າງອີງໃນໃບໂອນ — ບັນທຶກຊ້ຳບໍ່ໄດ້',
};

export const RESULT_LO: Record<ImportResult, string> = {
  DONE: 'ສຳເລັດ',
  PARTIAL: 'ສຳເລັດບາງສ່ວນ',
  FAILED: 'ບໍ່ສຳເລັດ',
  CANCELLED: 'ຍົກເລີກ',
};
