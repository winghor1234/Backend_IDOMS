/* Lao labels for server-made files (Excel exports); the screens translate codes themselves. */

export const SECTOR_LO: Record<string, string> = {
  ENERGY: 'ພະລັງງານ',
  MINING: 'ບໍ່ແຮ່',
  FACTORY: 'ໂຮງງານ',
  AGRICULTURE: 'ກະສິກຳ',
  OTHER: 'ອື່ນໆ',
};

export const OBLIGATION_STATUS_LO: Record<string, string> = {
  DRAFT: 'ຮ່າງ',
  REVIEW: 'ລໍຖ້າກວດກາ',
  RETURNED: 'ສົ່ງກັບແກ້ໄຂ',
  NOTIFIED: 'ແຈ້ງແລ້ວ',
  COLLECTING: 'ກຳລັງທວງ',
  ESCALATED: 'ທວງຂັ້ນສູງ',
  OBJECTION: 'ຄັດຄ້ານ / ຂໍຜ່ອນຜັນ',
  VERIFYING: 'ລໍຖ້າຢືນຢັນເງິນ',
  CLOSED: 'ປິດແລ້ວ',
  CANCELLED: 'ຍົກເລີກ',
};
