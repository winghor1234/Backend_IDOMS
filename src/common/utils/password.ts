import bcrypt from 'bcryptjs';

/**
 * bcrypt via bcryptjs (pure-JS → no native build in Alpine/CI). Hashes are
 * cross-compatible with the reference service's Python `bcrypt` ($2b$), so this
 * service verifies password_hash rows written by the FastAPI service and vice-versa.
 *
 * bcrypt only considers the first 72 bytes; we truncate explicitly (matching the
 * reference) so an over-long password can't smuggle bytes past the limit.
 */
const BCRYPT_COST = 12;

function truncate72(password: string): string {
  const bytes = Buffer.from(password, 'utf-8');
  return bytes.length <= 72 ? password : bytes.subarray(0, 72).toString('utf-8');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(BCRYPT_COST);
  return bcrypt.hash(truncate72(password), salt);
}

/**
 * A real cost-12 bcrypt hash of a random, discarded string. Sign-in compares against it when
 * the typed ID matches no account — or an account with no password yet — so that path pays
 * the same bcrypt cost as a wrong password. {@link verifyPassword} returns immediately on a
 * null hash, so without a real hash to spend the time on, "no such username" would answer
 * measurably faster than "wrong password": a username-enumeration oracle, and usernames are
 * far easier to guess than email addresses.
 */
export const DUMMY_BCRYPT_HASH = '$2b$12$yLuOIEHjWArxydHWQOhPteDUKMi3r8jJj6YkyDvBg5SqjRRi99Rxu';

/** Spend one real bcrypt comparison and report failure — see {@link DUMMY_BCRYPT_HASH}. */
export async function burnPasswordCheck(plain: string): Promise<false> {
  await verifyPassword(plain, DUMMY_BCRYPT_HASH);
  return false;
}

/** Constant-time verify; never throws (a malformed hash simply fails). */
export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return false;
  try {
    return await bcrypt.compare(truncate72(plain), hash);
  } catch {
    return false;
  }
}


