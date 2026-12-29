import type { PrismaClient } from '@/generated/prisma/client';
import { hashPassword } from '@/common/utils/password';
import { LAO_ORGS, person } from './data/lao';
import { pick, range } from './generate';
import { seedImageFile } from './images';

export interface DemoUserSeed {
  /** Stable seed-time handle (session labels, token hashes) — NOT a primary key. */
  key: string;
  /** Natural key: `User.email` is `@unique`. */
  email: string;
  /** Sign-in username (`User.username`, globally unique — so a derived tenant must drop it). */
  username?: string;
  name: string;
  /** System role SLUG (from `SYSTEM_ROLES`). */
  roleSlug: string;
  isPlatformStaff?: boolean;
  platformStaffRole?: 'owner' | 'operator' | 'finance' | 'support';
  /** Asset path for the avatar. */
  avatar: string;
}

/**
 * Owner / Admin / a read-only login (kept for demo creds), then Lao staff.
 * Each role login signs in with its email OR its username (`owner.demo` …).
 */
const ROLE_LOGINS: DemoUserSeed[] = [
  { key: 'user_demo_owner', email: 'owner@demo.test', username: 'owner.demo', name: 'ສົມສະໜຸກ ໄຊຍະວົງ (Somsanuk Xaiyavong)', roleSlug: 'role_owner', isPlatformStaff: true, platformStaffRole: 'owner', avatar: 'profiles/profile-male1.avif' },
  { key: 'user_demo_admin', email: 'admin@demo.test', username: 'admin.demo', name: 'ວັນນະລີ ພົມມະຈັນ (Vannaly Phommachanh)', roleSlug: 'role_admin', avatar: 'profiles/profile-female1.avif' },
  { key: 'user_demo_member', email: 'member@demo.test', username: 'member.demo', name: 'ນາລີ ແກ້ວປັນຍາ (Naly Keopanya)', roleSlug: 'role_executive', avatar: 'profiles/profile-female2.avif' },
];

/** A seeded flagship account: a `DemoUserSeed`, except that the email may be missing. */
export type SeedLogin = Omit<DemoUserSeed, 'email'> & { email: string | null };

/**
 * A member with NO email — the username-only path end to end: signs in as `nomail.demo`,
 * can't use "Forgot password" (the admin resets it), and shows `@nomail.demo` in Users.
 *
 * Kept out of `DEMO_USERS` on purpose: other seeders spread sample data over that list by
 * index (`pick(userIds, i)`), and one more entry would reshuffle who authored every seeded row
 * on a re-seed. `SEED_LOGINS` (below) is what users/members/sessions iterate.
 */
const USERNAME_ONLY_LOGIN: SeedLogin = {
  key: 'user_demo_nomail',
  email: null,
  username: 'nomail.demo',
  name: 'ນ້ອຍ ສີສຸວັນ (Noy Sisouvanh)',
  roleSlug: 'role_executive',
  avatar: 'profiles/profile-female2.avif',
};

const STAFF_ROLES = ['role_tracking', 'role_inspection', 'role_finance'] as const;

/** 16 more Lao staff on the flagship → 20 flagship users total. */
const FLAGSHIP_STAFF: DemoUserSeed[] = range(16).map((i) => {
  const p = person(i + 6);
  return {
    key: `user_demo_staff_${i}`,
    email: `${p.handle}.${i}@demo.test`,
    name: p.name,
    roleSlug: pick(STAFF_ROLES, i),
    avatar: p.avatar,
  };
});

/** One user per system role plus Lao staff — all on the flagship org. */
export const DEMO_USERS: DemoUserSeed[] = [...ROLE_LOGINS, ...FLAGSHIP_STAFF];

/**
 * One login per role (ລະບົບຕິດຕາມພັນທະ): tracking, auditor (ຜູ້ກວດສອບ), head (APPROVER — decides every request),
 * finance, executive and complaint desk. Kept out of `DEMO_USERS` for the same index-stability reason as the
 * username-only login — new logins are APPENDED so existing staff ids/barcodes stay put.
 */
const DEPARTMENT_LOGINS: SeedLogin[] = [
  { key: 'user_demo_tracking', email: 'tracking@demo.test', username: 'tracking.demo', name: 'ສົມໃຈ ພົມມະວົງ (Somchai — ຕິດຕາມພັນທະ)', roleSlug: 'role_tracking', avatar: 'profiles/profile-male1.avif' },
  { key: 'user_demo_inspection', email: 'inspection@demo.test', username: 'inspection.demo', name: 'ວິໄລ ສີສະຫວາດ (Vilay — ຜູ້ກວດສອບ)', roleSlug: 'role_inspection', avatar: 'profiles/profile-female1.avif' },
  { key: 'user_demo_inspection2', email: 'inspection2@demo.test', username: 'inspection2.demo', name: 'ບົວພັນ ແກ້ວມະນີ (Bouaphanh — ຫົວໜ້າ)', roleSlug: 'role_head', avatar: 'profiles/profile-male2.avif' },
  { key: 'user_demo_finance', email: 'finance@demo.test', username: 'finance.demo', name: 'ສົມສະຫວັນ ວົງດາລາ (Somsavanh — ການເງິນ)', roleSlug: 'role_finance', avatar: 'profiles/profile-female2.avif' },
  { key: 'user_demo_executive', email: 'executive@demo.test', username: 'executive.demo', name: 'ພອນສະຫວັນ ອິນທະວົງ (Phonesavanh — ຜູ້ບໍລິຫານ)', roleSlug: 'role_executive', avatar: 'profiles/profile-male1.avif' },
  { key: 'user_demo_complaint', email: 'complaint@demo.test', username: 'complaint.demo', name: 'ມະນີວອນ ສຸລິຍະ (Manivone — ຮັບຄຳຮ້ອງ)', roleSlug: 'role_complaint', avatar: 'profiles/profile-female1.avif' },
  // Records payments; finance@ verifies them (the recorder may not verify its own).
  { key: 'user_demo_finance2', email: 'finance2@demo.test', username: 'finance2.demo', name: 'ຄຳແພງ ສີລາວົງ (Khamphaeng — ການເງິນ ບັນທຶກ)', roleSlug: 'role_finance', avatar: 'profiles/profile-male2.avif' },
];

/** Every flagship account the seed creates. */
// Department logins AFTER the username-only member: staff ids/barcodes derive from the index,
// so appending keeps every existing member's barcode stable on a re-seed.
export const SEED_LOGINS: SeedLogin[] = [...DEMO_USERS, USERNAME_ONLY_LOGIN, ...DEPARTMENT_LOGINS];

/** The key a seeded user is looked up by in `seedUsers`' result: its email, else its username. */
export function seedLogin(u: { email: string | null; username?: string | null }): string {
  const login = u.email ?? u.username;
  if (!login) throw new Error('a seeded user needs an email or a username');
  return login;
}

/** One owner per satellite org (the 19 non-flagship orgs), for cross-org realism. */
export interface SatelliteOwnerSeed {
  slug: string;
  email: string;
  name: string;
  avatar: string;
}
export const SATELLITE_OWNERS: SatelliteOwnerSeed[] = LAO_ORGS.slice(1).map((o, i) => {
  const p = person(i + 3);
  return { slug: o.slug, email: `owner@${o.slug}.test`, name: p.name, avatar: p.avatar };
});

export const DEMO_PASSWORD = 'Password123';

/**
 * Upserts every demo user (flagship staff + satellite owners), all sharing
 * `DEMO_PASSWORD`, each with an uploaded avatar. `avatar_url` stores the bare storage KEY
 * (not a presigned URL): every serializer that returns a user — /me, members, users,
 * orders — re-signs an internal key per request (see src/infra/storage/avatar.ts), so the
 * link never expires. Returns the generated id per user keyed by `seedLogin` (the email, or
 * the username for the one account without one) — downstream modules link by that id, never
 * the seed handle.
 */
export async function seedUsers(prisma: PrismaClient): Promise<Map<string, bigint>> {
  const password = await hashPassword(DEMO_PASSWORD);
  const idByEmail = new Map<string, bigint>();

  const all: {
    email: string | null;
    username: string | null;
    name: string;
    avatar: string;
    isStaff: boolean;
    staffRole: string | null;
  }[] = [
    ...SEED_LOGINS.map((u) => ({ email: u.email, username: u.username ?? null, name: u.name, avatar: u.avatar, isStaff: u.isPlatformStaff ?? false, staffRole: u.platformStaffRole ?? null })),
    ...SATELLITE_OWNERS.map((u) => ({ email: u.email, username: null, name: u.name, avatar: u.avatar, isStaff: false, staffRole: null })),
  ];

  for (const u of all) {
    const login = seedLogin(u);
    const avatar = await seedImageFile(prisma, { orgId: null, domain: 'avatars', slot: login, asset: u.avatar });
    const row = await prisma.user.upsert({
      // Email is the natural key when there is one — re-seeding an older DB then ADDS the
      // username to the existing row instead of creating a second account.
      where: u.email ? { email: u.email } : { username: u.username ?? undefined },
      update: {
        name: u.name,
        is_platform_staff: u.isStaff,
        platform_staff_role: u.staffRole,
        avatar_url: avatar?.key ?? undefined,
        ...(u.username ? { username: u.username } : {}),
      },
      create: {
        email: u.email,
        username: u.username,
        name: u.name,
        password_hash: password,
        status: 'ACTIVE',
        is_platform_staff: u.isStaff,
        platform_staff_role: u.staffRole,
        avatar_url: avatar?.key ?? null,
      },
    });
    idByEmail.set(login, row.id);
  }
  console.log(`  ✓ ${all.length} users (${DEMO_USERS.length} flagship + ${SATELLITE_OWNERS.length} satellite owners; password: ${DEMO_PASSWORD})`);
  return idByEmail;
}
