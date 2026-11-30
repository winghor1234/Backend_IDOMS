import {
  normalizeUsername,
  type UsernameProblem,
  usernameBase,
  usernameCandidates,
  usernameProblem,
} from '@/common/validation/username';
import type { UsersRepository } from '@/modules/users/users.repository';

/**
 * "Is this username free?" — the live check behind the username field on the portal's Add
 * staff form (`GET /users/username-available`) and the console's (`GET
 * /platform/users/username-available`), and the `suggestion` a 409 `taken` carries.
 */

export interface UsernameAvailability {
  /** The canonical form that would be stored — what the field should show once it blurs. */
  username: string;
  available: boolean;
  reason: 'taken' | UsernameProblem | null;
  /** A free, valid alternative close to what was typed, when there is one. */
  suggestion: string | null;
}

type TakenLookup = Pick<UsersRepository, 'findTakenUsernames'>;

/**
 * The first free username near `raw`: its own cleaned-up form (unless that is `skip`, the one
 * just found taken), then `base.orgslug`, then `base2`…`base9`. One query for all of them.
 * Null when `raw` has no ASCII to build from (a name typed in Lao script) or every candidate
 * is taken.
 */
export async function suggestFreeUsername(
  repo: TakenLookup,
  raw: string,
  orgSlug?: string | null,
  skip?: string,
): Promise<string | null> {
  const base = usernameBase(raw);
  if (!base) return null;
  const own = base !== skip && usernameProblem(base) === null ? [base] : [];
  const candidates = [...own, ...usernameCandidates(base, orgSlug)];
  const taken = await repo.findTakenUsernames(candidates);
  return candidates.find((c) => !taken.has(c)) ?? null;
}

export async function checkUsernameAvailability(
  repo: TakenLookup,
  raw: string,
  orgSlug?: string | null,
): Promise<UsernameAvailability> {
  const username = normalizeUsername(raw);
  const problem = usernameProblem(username);
  if (problem) {
    return {
      username,
      available: false,
      reason: problem,
      suggestion: await suggestFreeUsername(repo, raw, orgSlug, username),
    };
  }
  const taken = await repo.findTakenUsernames([username]);
  if (!taken.has(username)) return { username, available: true, reason: null, suggestion: null };
  return {
    username,
    available: false,
    reason: 'taken',
    suggestion: await suggestFreeUsername(repo, username, orgSlug, username),
  };
}
