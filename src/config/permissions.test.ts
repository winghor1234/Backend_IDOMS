import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_PERMISSION_CODES, DANGER_ZONE_CODES, isKnownPermissionCode, SYSTEM_ROLES } from './permissions';

/**
 * Drift guard for the permission catalog (`src/config/permissions.ts`).
 *
 * The catalog is the single source of truth: it seeds the `Permission` table, expands into
 * role grants, and is returned to the front-ends via `/me`. A route gated on a code the catalog
 * doesn't contain is silently un-grantable — no role gets it, so the guarded feature is invisible
 * to everyone (the admin `useCan` has no owner bypass). These are static-analysis checks — no DB,
 * no imports of the route files — so they stay in the fast unit suite.
 */

const SRC = join(process.cwd(), 'src');

/** All `*.routes.ts` under src/, recursively. */
function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(full));
    else if (entry.name.endsWith('.routes.ts')) out.push(full);
  }
  return out;
}

/** Strip block + line comments so a `requirePermission(...)` inside a doc comment isn't parsed. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Module-level `const NAME = 'code'` / `"code"` declarations, so identifier args can be resolved. */
function constMap(src: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(['"])([^'"]+)\2\s*;/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const [, name, , value] = m;
    if (name && value) map.set(name, value);
  }
  return map;
}

interface Gate {
  file: string;
  /** The literal code, or null when an arg didn't resolve to a known form. */
  code: string | null;
  raw: string;
}

/**
 * Resolve one `requirePermission`/`requireAnyPermission` argument token to a code. Handles
 * every form actually written in this codebase: a string literal, a bare `const` identifier,
 * and a template literal that interpolates one identifier plus a literal suffix (e.g.
 * `` `${PERM}.view` ``).
 */
function resolveArgToken(token: string, consts: Map<string, string>): string | null {
  const t = token.trim();
  const literal = t.match(/^(['"])([^'"]+)\1$/);
  if (literal?.[2] != null) return literal[2];
  const template = t.match(/^`\$\{([A-Za-z_][A-Za-z0-9_]*)\}([^`]*)`$/);
  if (template?.[1] != null) {
    const base = consts.get(template[1]);
    return base != null ? `${base}${template[2] ?? ''}` : null;
  }
  const identifier = t.match(/^[A-Za-z_][A-Za-z0-9_]*$/);
  if (identifier) return consts.get(t) ?? null;
  return null;
}

/**
 * Every `requirePermission(<arg>)` and `requireAnyPermission(<arg>, <arg>, …)` call, each arg
 * resolved to a code. `requireAnyPermission` is OR-eligibility (any one code held is enough),
 * but for drift-checking purposes every arg still has to resolve to a real catalog code, so
 * each is pushed as its own gate.
 */
function gatesIn(file: string): Gate[] {
  const src = stripComments(readFileSync(file, 'utf8'));
  const consts = constMap(src);
  const rel = file.slice(process.cwd().length + 1);
  const gates: Gate[] = [];

  const singleRe = /\brequirePermission\(\s*(?:(['"])([^'"]+)\1|([A-Za-z_][A-Za-z0-9_]*))\s*\)/g;
  for (let m = singleRe.exec(src); m; m = singleRe.exec(src)) {
    const literal = m[2];
    const identifier = m[3];
    if (literal != null) gates.push({ file: rel, code: literal, raw: `requirePermission(${literal})` });
    else if (identifier != null) {
      gates.push({ file: rel, code: consts.get(identifier) ?? null, raw: `requirePermission(${identifier})` });
    }
  }

  const anyRe = /\brequireAnyPermission\(([^()]*)\)/g;
  for (let m = anyRe.exec(src); m; m = anyRe.exec(src)) {
    const argList = m[1] ?? '';
    for (const token of argList.split(',')) {
      if (!token.trim()) continue;
      gates.push({ file: rel, code: resolveArgToken(token, consts), raw: `requireAnyPermission(${argList})` });
    }
  }

  return gates;
}

const ALL_GATES = routeFiles(SRC).flatMap(gatesIn);

/** A system role by name, narrowed away from the `'ALL'` shorthand so `.grants` is a code list. */
function explicitGrants(name: string): string[] {
  const role = SYSTEM_ROLES.find((r) => r.name === name);
  if (!role) throw new Error(`no such system role: ${name}`);
  if (role.grants === 'ALL') throw new Error(`${name} unexpectedly grants ALL`);
  return role.grants;
}

/** True when the role holds `code`, whether by explicit grant or the `'ALL'` shorthand. */
function holds(name: string, code: string): boolean {
  const role = SYSTEM_ROLES.find((r) => r.name === name);
  if (!role) throw new Error(`no such system role: ${name}`);
  return role.grants === 'ALL' || role.grants.includes(code);
}

describe('permission catalog vs. route gates', () => {
  it('finds route gates to check (sanity — the scanner is not silently empty)', () => {
    expect(ALL_GATES.length).toBeGreaterThan(50);
  });

  it('resolves every permission-guard argument to a code', () => {
    const unresolved = ALL_GATES.filter((g) => g.code == null).map((g) => `${g.file}: ${g.raw}`);
    expect(unresolved).toEqual([]);
  });

  it('gates only on codes that exist in the catalog', () => {
    const unknown = ALL_GATES.filter((g) => g.code != null && !isKnownPermissionCode(g.code)).map((g) => `${g.file}: ${g.code}`);
    expect(unknown).toEqual([]);
  });
});

describe('permission catalog integrity', () => {
  it('has no duplicate codes', () => {
    const seen = new Set<string>();
    const dupes = ALL_PERMISSION_CODES.filter((c) => (seen.has(c) ? true : (seen.add(c), false)));
    expect(dupes).toEqual([]);
  });

  it('grants only catalog codes to every system role', () => {
    const bad: string[] = [];
    for (const role of SYSTEM_ROLES) {
      if (role.grants === 'ALL') continue;
      for (const code of role.grants) if (!isKnownPermissionCode(code)) bad.push(`${role.name}: ${code}`);
    }
    expect(bad).toEqual([]);
  });

  it('ships the four base roles plus the five obligation-tracking roles', () => {
    expect(SYSTEM_ROLES.map((r) => r.name)).toEqual([
      'Owner',
      'Admin',
      'Manager',
      'Member',
      'ຝ່າຍຕິດຕາມພັນທະ',
      'ຝ່າຍກວດກາ',
      'ຫົວໜ້າ (ຜູ້ອະນຸມັດ)',
      'ຝ່າຍການເງິນ',
      'ຜູ້ບໍລິຫານ',
    ]);
  });

  it('keeps reviewer and approver apart, and the executive read-only', () => {
    const grants = (id: string) => {
      const g = SYSTEM_ROLES.find((r) => r.id === id)?.grants;
      return g === 'ALL' || !g ? [] : g;
    };
    expect(grants('role_inspection')).not.toContain('obligations.approve');
    expect(grants('role_inspection')).not.toContain('projects.approve');
    expect(grants('role_head')).not.toContain('obligations.review');
    expect(grants('role_head')).not.toContain('projects.review');
    expect(grants('role_executive').filter((c) => !c.endsWith('.read') && !c.startsWith('platform.'))).toEqual([]);
  });

  it('every department grant is a known permission code', () => {
    const unknown = SYSTEM_ROLES.flatMap((r) => (r.grants === 'ALL' ? [] : r.grants)).filter((c) => !isKnownPermissionCode(c));
    expect(unknown).toEqual([]);
  });

  it('keeps the danger-zone codes in the catalog', () => {
    expect(DANGER_ZONE_CODES.filter((c) => !isKnownPermissionCode(c))).toEqual([]);
  });

  /**
   * PATCH /organizations/me is gated on this code, and it reaches the org's tax identity and
   * billing address, not just its branding. The Member role is the read-only analyst tier — if
   * a future grants edit swept this code into MEMBER_GRANTS, every analyst would silently gain
   * the ability to rewrite it.
   */
  it('grants platform.organizations.manage to Owner/Admin/Manager and withholds it from Member', () => {
    const code = 'platform.organizations.manage';
    expect(holds('Owner', code)).toBe(true);
    expect(holds('Admin', code)).toBe(true);
    expect(holds('Manager', code)).toBe(true);
    expect(holds('Member', code)).toBe(false);
  });

  /**
   * Owner alone holds the danger zone. Admin and Manager are "everything else": a future edit
   * that dropped a code from the danger list would hand ownership transfer or org deletion to
   * every Admin, silently.
   */
  it('withholds the danger-zone codes from Admin and Manager, and grants them to Owner', () => {
    for (const code of DANGER_ZONE_CODES) {
      expect(holds('Owner', code)).toBe(true);
      expect(holds('Admin', code)).toBe(false);
      expect(holds('Manager', code)).toBe(false);
    }
  });

  /**
   * Member is the read-only analyst tier: it may look, never change. Nothing in its grants may
   * carry a write-flavoured suffix, so a "fix a 403" edit that appends a `.manage` or
   * `.invite` code to MEMBER_GRANTS fails loudly instead of quietly promoting every analyst.
   */
  it('keeps Member read-only', () => {
    const writeish = /\.(manage|invite|remove|delete|barcode|export|restore|upload|adjust|reset|enforce|replay|test)$/;
    const bad = explicitGrants('Member').filter((c) => writeish.test(c) || c === 'modules.permanent_delete');
    expect(bad).toEqual([]);
  });

  /**
   * The Trash umbrella capabilities are checked IN ADDITION to the owning resource's code, so
   * Manager must hold them (or nobody below Owner could undo anything) and Member must not.
   */
  it('lets Manager restore and permanently delete from the Trash, but not Member', () => {
    for (const code of ['modules.restore', 'modules.permanent_delete']) {
      expect(holds('Manager', code)).toBe(true);
      expect(holds('Member', code)).toBe(false);
    }
  });

});
