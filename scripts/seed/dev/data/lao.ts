/**
 * Lao demo dataset — the single source of truth for the dev seed's realistic content.
 *
 * Bilingual "ລາວ (English)" names, Vientiane addresses, +856 phones, and Lao staff &
 * customers. Modules under `scripts/seed/dev/` map over these pools (via ./generate.ts
 * helpers) to produce ≥20 rows per model.
 *
 * Keys (`key: '…'`) are seed-registry handles, not primary keys.
 */

/** Bilingual value: Lao script + English. */
export interface Bi {
  lo: string;
  en: string;
}

/** Render a bilingual value as the app's canonical "ລາວ (English)" label. */
export function bilingual(b: Bi): string {
  return `${b.lo} (${b.en})`;
}

// ─── People ──────────────────────────────────────────────────────────────────────
// Given names carry a gender so avatars (profile-male*/profile-female*) match; family
// names are drawn independently. `person(i)` composes a stable, unique-enough identity.

interface Given {
  lo: string;
  roman: string;
  g: 'm' | 'f';
}

export const LAO_GIVEN_NAMES: Given[] = [
  { lo: 'ສົມພອນ', roman: 'Somphone', g: 'm' },
  { lo: 'ວົງໄຊ', roman: 'Vongsai', g: 'm' },
  { lo: 'ບຸນມີ', roman: 'Bounmy', g: 'm' },
  { lo: 'ຄຳພອນ', roman: 'Khamphone', g: 'm' },
  { lo: 'ສີສະຫວາດ', roman: 'Sisavath', g: 'm' },
  { lo: 'ທອງດີ', roman: 'Thongdy', g: 'm' },
  { lo: 'ໄຊຍະສິດ', roman: 'Xaiyasith', g: 'm' },
  { lo: 'ພູທອນ', roman: 'Phouthone', g: 'm' },
  { lo: 'ອານຸສອນ', roman: 'Anousone', g: 'm' },
  { lo: 'ກອງແກ້ວ', roman: 'Kongkeo', g: 'm' },
  { lo: 'ວິໄລ', roman: 'Vilai', g: 'f' },
  { lo: 'ມະນີວັນ', roman: 'Manivanh', g: 'f' },
  { lo: 'ຈັນທະລາ', roman: 'Chanthala', g: 'f' },
  { lo: 'ນາລີ', roman: 'Naly', g: 'f' },
  { lo: 'ພອນທິບ', roman: 'Phonethip', g: 'f' },
  { lo: 'ສຸກສະຫວັນ', roman: 'Souksavanh', g: 'f' },
  { lo: 'ດາລາ', roman: 'Dala', g: 'f' },
  { lo: 'ແກ້ວມະນີ', roman: 'Keomany', g: 'f' },
  { lo: 'ບົວຄຳ', roman: 'Bouakham', g: 'f' },
  { lo: 'ພິມພາ', roman: 'Phimpha', g: 'f' },
  { lo: 'ໄຊຄຳ', roman: 'Xaikham', g: 'm' },
  { lo: 'ຄຳຫລ້າ', roman: 'Khamla', g: 'm' },
  { lo: 'ສົມຈິດ', roman: 'Somchit', g: 'm' },
  { lo: 'ອຳໄພ', roman: 'Amphai', g: 'f' },
  { lo: 'ນ້ອຍ', roman: 'Noy', g: 'f' },
  { lo: 'ຕຸ້ຍ', roman: 'Tuy', g: 'm' },
  { lo: 'ຫຼ້າ', roman: 'La', g: 'm' },
  { lo: 'ແສງດາວ', roman: 'Sengdao', g: 'f' },
  { lo: 'ວັນນະສອນ', roman: 'Vannasone', g: 'm' },
  { lo: 'ພັດທະນາ', roman: 'Phatthana', g: 'm' },
];

export const LAO_FAMILY_NAMES: { lo: string; roman: string }[] = [
  { lo: 'ວົງສາ', roman: 'Vongsa' },
  { lo: 'ພົມມະຈັນ', roman: 'Phommachanh' },
  { lo: 'ສີຫາລາດ', roman: 'Sihalath' },
  { lo: 'ແກ້ວປັນຍາ', roman: 'Keopanya' },
  { lo: 'ຈັນທະວົງ', roman: 'Chanthavong' },
  { lo: 'ພັນທະວົງ', roman: 'Phanthavong' },
  { lo: 'ອິນທະວົງ', roman: 'Inthavong' },
  { lo: 'ສຸວັນນະລາດ', roman: 'Souvannalath' },
  { lo: 'ລັດຕະນະວົງ', roman: 'Rattanavong' },
  { lo: 'ໄຊຍະວົງ', roman: 'Xaiyavong' },
  { lo: 'ບຸບຜາ', roman: 'Boupha' },
  { lo: 'ດວງມະນີ', roman: 'Douangmany' },
  { lo: 'ພິລະວົງ', roman: 'Philavong' },
  { lo: 'ວໍລະຈິດ', roman: 'Volachit' },
  { lo: 'ສີສົມບັດ', roman: 'Sisombath' },
  { lo: 'ຄຳມະນີວົງ', roman: 'Khammanyvong' },
  { lo: 'ນໍລະສິງ', roman: 'Norasing' },
  { lo: 'ພົງສະຫວັນ', roman: 'Phongsavanh' },
  { lo: 'ວິໄລພອນ', roman: 'Vilayphone' },
  { lo: 'ອຸ່ນແກ້ວ', roman: 'Ounkeo' },
];

export interface Person {
  /** "ຊື່ ນາມສະກຸນ (Roman Roman)" */
  name: string;
  roman: string;
  gender: 'm' | 'f';
  /** ASCII handle for emails, e.g. `somphone.vongsa`. */
  handle: string;
  /** Asset path for the avatar (a profile-male / profile-female file). */
  avatar: string;
}

const MALE_AVATARS = [1, 2, 3, 4, 5, 6].map((n) => `profiles/profile-male${n}.avif`);
const FEMALE_AVATARS = [1, 2, 3, 4].map((n) => `profiles/profile-female${n}.avif`);

/** Compose a deterministic Lao person for row index `i`. */
export function person(i: number): Person {
  const g = LAO_GIVEN_NAMES[i % LAO_GIVEN_NAMES.length]!;
  const f = LAO_FAMILY_NAMES[(i * 7 + 3) % LAO_FAMILY_NAMES.length]!;
  const avatars = g.g === 'm' ? MALE_AVATARS : FEMALE_AVATARS;
  const avatar = avatars[i % avatars.length]!;
  return {
    name: `${g.lo} ${f.lo} (${g.roman} ${f.roman})`,
    roman: `${g.roman} ${f.roman}`,
    gender: g.g,
    handle: `${g.roman}.${f.roman}`.toLowerCase(),
    avatar,
  };
}

// ─── Addresses (Vientiane-centric) ─────────────────────────────────────────────────

const VIENTIANE_VILLAGES = [
  'ບ້ານໜອງບອນ',
  'ບ້ານໂພນທັນ',
  'ບ້ານດົງປ່າແຫຼວ',
  'ບ້ານໜອງດ້ວງ',
  'ບ້ານສີບຸນເຮືອງ',
  'ບ້ານໂພນສະຫວາດ',
  'ບ້ານທົ່ງກາງ',
  'ບ້ານຫັດສະດີ',
  'ບ້ານໜອງໜ່ຽງ',
  'ບ້ານສະພານທອງ',
  'ບ້ານໄຊສະຫວາດ',
  'ບ້ານຈອມມະນີ',
];
const VIENTIANE_ROADS = [
  'ຖະໜົນລ້ານຊ້າງ',
  'ຖະໜົນສາມແສນໄທ',
  'ຖະໜົນໄກສອນ ພົມວິຫານ',
  'ຖະໜົນທ່າເດື່ອ',
  'ຖະໜົນດົງໂດກ',
  'ຖະໜົນໂພນຕ້ອງ',
  'ຖະໜົນນົງບອນ',
  'ຖະໜົນຫ້ວຍຫົງ',
];

/** A deterministic Vientiane street address (Lao). */
export function laoAddress(i: number): string {
  const village = VIENTIANE_VILLAGES[i % VIENTIANE_VILLAGES.length]!;
  const road = VIENTIANE_ROADS[(i * 3) % VIENTIANE_ROADS.length]!;
  const no = 15 + ((i * 17) % 220);
  return `ເຮືອນເລກທີ ${no}, ${village}, ${road}, ນະຄອນຫຼວງວຽງຈັນ`;
}

// ─── Organizations (20 Lao businesses) ─────────────────────────────────────────────
// Index 0 is the flagship (slug `demo`) — keeps the demo logins. The rest are lighter
// but real Lao cafés/restaurants/shops that give the platform console a cross-org spread
// and lift every per-org singleton to ≥20.

export interface OrgProfile {
  slug: string;
  name: Bi;
  /** Free-text business type shown in the UI (kept lowercase per branch convention). */
  kind: string;
  /** Asset path for the org logo (organizations/ or logos/). */
  logo: string;
}

export const LAO_ORGS: OrgProfile[] = [
  { slug: 'demo', name: { lo: 'ດອກຈຳປາ ຄາເຟ່ & ຮ້ານອາຫານ', en: 'Dok Champa Café & Restaurant' }, kind: 'restaurant', logo: 'organizations/logopom2.avif' },
  { slug: 'saffron', name: { lo: 'ຄາເຟ່ ຊາຝຣອນ', en: 'Saffron Coffee' }, kind: 'cafe', logo: 'organizations/mukca.avif' },
  { slug: 'kualao', name: { lo: 'ຮ້ານອາຫານ ຄົວລາວ', en: 'Kua Lao Restaurant' }, kind: 'restaurant', logo: 'logos/starbucks.avif' },
  { slug: 'sinouk', name: { lo: 'ຊີນຸກ ຄາເຟ່', en: 'Sinouk Coffee' }, kind: 'cafe', logo: 'organizations/Starbucks_Corporation_Logo_2011.svg.avif' },
  { slug: 'lanexang', name: { lo: 'ລ້ານຊ້າງ ເບເກີຣີ', en: 'Lane Xang Bakery' }, kind: 'bakery', logo: 'logos/mcdonald.avif' },
  { slug: 'khaijeow', name: { lo: 'ໄຂ່ຈຽວ ອາຫານເຊົ້າ', en: 'Khai Jeow Breakfast' }, kind: 'cafe', logo: 'logos/google.avif' },
  { slug: 'namkhong', name: { lo: 'ນ້ຳຂອງ ຊີຟູດ', en: 'Nam Khong Seafood' }, kind: 'restaurant', logo: 'logos/amazon.avif' },
  { slug: 'pakse', name: { lo: 'ປາກເຊ ກາເຟ່', en: 'Pakse Coffee House' }, kind: 'cafe', logo: 'logos/coca_cola.avif' },
  { slug: 'vangvieng', name: { lo: 'ວັງວຽງ ພິດຊ່າ', en: 'Vang Vieng Pizza' }, kind: 'restaurant', logo: 'logos/adidas.avif' },
  { slug: 'mekong', name: { lo: 'ແມ່ຂອງ ບາ & ກຣິວ', en: 'Mekong Bar & Grill' }, kind: 'restaurant', logo: 'organizations/logopom2.avif' },
  { slug: 'chao', name: { lo: 'ເຂົ້າ ໜົມຈີນ', en: 'Chao Noodle' }, kind: 'restaurant', logo: 'organizations/mukca.avif' },
  { slug: 'joma', name: { lo: 'ໂຈມາ ເບເກີຣີ ຄາເຟ່', en: 'Joma Bakery Café' }, kind: 'cafe', logo: 'logos/starbucks.avif' },
  { slug: 'tuktuk', name: { lo: 'ຕຸກຕຸກ ສະຕຣີດຟູດ', en: 'Tuk Tuk Street Food' }, kind: 'restaurant', logo: 'logos/mcdonald.avif' },
  { slug: 'phousi', name: { lo: 'ພູສີ ຄາເຟ່', en: 'Phousi Café' }, kind: 'cafe', logo: 'logos/google.avif' },
  { slug: 'daolin', name: { lo: 'ດາວລິນ ຮ້ານອາຫານ', en: 'Daolin Restaurant' }, kind: 'restaurant', logo: 'logos/amazon.avif' },
  { slug: 'lao1', name: { lo: 'ລາວ ວັນ ຊຸບເປີ້ໂຄ້ຟ', en: 'Lao One Superkoff' }, kind: 'cafe', logo: 'logos/coca_cola.avif' },
  { slug: 'khoplai', name: { lo: 'ຄົບໄລ ຊາໂນ້ດ', en: 'Khoplai Bistro' }, kind: 'restaurant', logo: 'logos/adidas.avif' },
  { slug: 'namphu', name: { lo: 'ນ້ຳພຸ ໄອສຄຣີມ', en: 'Nam Phu Ice Cream' }, kind: 'retail', logo: 'organizations/logopom2.avif' },
  { slug: 'thatluang', name: { lo: 'ທາດຫຼວງ ເດລີ', en: 'That Luang Deli' }, kind: 'retail', logo: 'organizations/mukca.avif' },
  { slug: 'sabaidee', name: { lo: 'ສະບາຍດີ ຄາເຟ່', en: 'Sabaidee Café' }, kind: 'cafe', logo: 'logos/starbucks.avif' },
];

// ─── Branch locations (Vientiane districts + provincial cities) ─────────────────────

export const LAO_BRANCH_LOCATIONS: { code: string; name: Bi; district: string }[] = [
  { code: 'CHAN', name: { lo: 'ສາຂາ ຈັນທະບູລີ', en: 'Chanthabuly Branch' }, district: 'Chanthabuly' },
  { code: 'SIKH', name: { lo: 'ສາຂາ ສີໂຄດຕະບອງ', en: 'Sikhottabong Branch' }, district: 'Sikhottabong' },
  { code: 'XAYS', name: { lo: 'ສາຂາ ໄຊເສດຖາ', en: 'Xaysetha Branch' }, district: 'Xaysetha' },
  { code: 'SISA', name: { lo: 'ສາຂາ ສີສັດຕະນາກ', en: 'Sisattanak Branch' }, district: 'Sisattanak' },
  { code: 'HADX', name: { lo: 'ສາຂາ ຫາດຊາຍຟອງ', en: 'Hadxayfong Branch' }, district: 'Hadxayfong' },
  { code: 'LPRB', name: { lo: 'ສາຂາ ຫຼວງພະບາງ', en: 'Luang Prabang Branch' }, district: 'Luang Prabang' },
  { code: 'PAKX', name: { lo: 'ສາຂາ ປາກເຊ', en: 'Pakse Branch' }, district: 'Pakse' },
  { code: 'SVNK', name: { lo: 'ສາຂາ ສະຫວັນນະເຂດ', en: 'Savannakhet Branch' }, district: 'Kaysone Phomvihane' },
  { code: 'VGVG', name: { lo: 'ສາຂາ ວັງວຽງ', en: 'Vang Vieng Branch' }, district: 'Vang Vieng' },
];
