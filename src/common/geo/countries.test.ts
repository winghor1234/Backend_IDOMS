import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRIES, COUNTRIES_BY_CONTINENT, country, isCountryCode } from '@/common/geo/countries';
import { LANGUAGE_CATALOG, LANGUAGE_CATALOG_BY_REGION } from '@/common/locale/catalog';

/**
 * The country catalog and the flag directory are two halves of one fact, kept in different
 * places — a constant in `src/`, 250 files in `assets/`. Nothing at build time connects them,
 * so this suite is what stops a catalog entry from pointing at a 404.
 */

const FLAG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../assets/images/flags');

describe('the catalog and the flag files agree', () => {
  it('every country has a flag file at the path it advertises', () => {
    const missing = COUNTRIES.filter(
      (c) => !existsSync(resolve(FLAG_DIR, `${c.code.toLowerCase()}.svg`)),
    ).map((c) => `${c.code} (${c.name_en})`);
    expect(missing).toEqual([]);
  });

  it('every language flag resolves to a real country and a real file', () => {
    // The language catalog derives `flag_code` from a region subtag, which is a string split —
    // a typo'd `intl_tag` would silently produce a flag nobody ships.
    for (const l of LANGUAGE_CATALOG) {
      expect({ code: l.code, known: isCountryCode(l.flag_code) }).toEqual({
        code: l.code,
        known: true,
      });
      expect(existsSync(resolve(FLAG_DIR, `${l.flag_code.toLowerCase()}.svg`))).toBe(true);
    }
  });

  it('English shows the British flag, not the American one its Intl tag would imply', () => {
    const en = LANGUAGE_CATALOG.find((l) => l.code === 'en');
    expect(en?.intl_tag).toBe('en-US');
    expect(en?.flag_code).toBe('GB');
  });

  it('advertises a root-relative path, never a full URL', () => {
    // The API host differs per deploy (localhost, the VPS, the k8s ingress). A baked-in origin
    // would work in dev and 404 in production.
    for (const c of COUNTRIES) expect(c.flag_url).toBe(`/static/flags/${c.code.toLowerCase()}.svg`);
  });
});

describe('the list itself', () => {
  it('covers every country and territory with an alpha-2 code', () => {
    expect(COUNTRIES.length).toBe(250);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(250);
  });

  it('is already sorted, so a picker never needs to sort it', () => {
    // Order is part of the data: nearest continent first for this product's market, nearest
    // zone first inside it. Five frontends rendering it raw must all agree, which they only
    // can if the server is the one that decided.
    expect(COUNTRIES_BY_CONTINENT.map((g) => g.region)).toEqual([
      'Asia',
      'Oceania',
      'Europe',
      'Americas',
      'Africa',
      'Antarctic',
    ]);
    const asia = COUNTRIES_BY_CONTINENT[0]!;
    expect(asia.zones[0]?.subregion).toBe('South-Eastern Asia');
    expect(asia.zones[0]?.countries.map((c) => c.code)).toContain('LA');
  });

  it('groups without losing or duplicating a row', () => {
    const grouped = COUNTRIES_BY_CONTINENT.flatMap((g) => g.zones.flatMap((z) => z.countries));
    expect(grouped.map((c) => c.code)).toEqual(COUNTRIES.map((c) => c.code));
  });

  it('carries what an address form and a phone field both need', () => {
    const la = country('la');
    expect(la).toMatchObject({
      code: 'LA',
      code3: 'LAO',
      name_en: 'Laos',
      region: 'Asia',
      subregion: 'South-Eastern Asia',
      calling_code: '+856',
      currency: 'LAK',
    });
  });

  it('looks up case-insensitively, because stored columns are not consistently cased', () => {
    expect(country('th')?.code).toBe('TH');
    expect(country('Th')?.code).toBe('TH');
    expect(country('zz')).toBeUndefined();
    expect(isCountryCode(null)).toBe(false);
  });

  it('leaves the uninhabited Antarctic territories without a zone rather than inventing one', () => {
    const antarctic = COUNTRIES_BY_CONTINENT.find((g) => g.region === 'Antarctic');
    expect(antarctic?.zones).toHaveLength(1);
    expect(antarctic?.zones[0]?.subregion).toBe('');
  });
});

describe('the language catalog inherits the geography of its flag', () => {
  it('gives every language the continent and zone of the country on its row', () => {
    // The filter in the add-language picker is drawn from these two fields while the flag next
    // to them comes from `flag_code`. If they could disagree, a language would sit under a
    // continent its own flag contradicts.
    for (const l of LANGUAGE_CATALOG) {
      const home = country(l.flag_code);
      expect({ code: l.code, region: l.region, subregion: l.subregion }).toEqual({
        code: l.code,
        region: home?.region,
        subregion: home?.subregion,
      });
    }
  });

  it('orders the grouped view so each zone is one contiguous run', () => {
    const seen = new Set<string>();
    let current = '';
    for (const l of LANGUAGE_CATALOG_BY_REGION) {
      const zone = `${l.region}/${l.subregion}`;
      if (zone === current) continue;
      // A zone reappearing after another one intervened would split its heading in two.
      expect({ zone, alreadyClosed: seen.has(zone) }).toEqual({ zone, alreadyClosed: false });
      seen.add(zone);
      current = zone;
    }
  });

  it('is the same set as the flat catalog, only reordered', () => {
    const codes = (list: readonly { code: string }[]) => [...list.map((l) => l.code)].sort();
    expect(codes(LANGUAGE_CATALOG_BY_REGION)).toEqual(codes(LANGUAGE_CATALOG));
    expect(LANGUAGE_CATALOG_BY_REGION).toHaveLength(LANGUAGE_CATALOG.length);
  });

  it('puts Asia first and Lao first within it — this is a Lao product', () => {
    const first = LANGUAGE_CATALOG_BY_REGION[0];
    expect({ region: first?.region, code: first?.code }).toEqual({ region: 'Asia', code: 'lo' });
  });

  it('leads each zone with the languages that ship an interface', () => {
    // Within a zone a bundled language outranks a content-only one, so the five an org can
    // actually run its apps in never sit below a language it cannot.
    const byZone = new Map<string, boolean[]>();
    for (const l of LANGUAGE_CATALOG_BY_REGION) {
      const zone = `${l.region}/${l.subregion}`;
      byZone.set(zone, [...(byZone.get(zone) ?? []), l.has_ui_bundle]);
    }
    for (const [zone, flags] of byZone) {
      expect({ zone, sorted: flags.join() }).toEqual({
        zone,
        sorted: [...flags].sort((a, b) => Number(b) - Number(a)).join(),
      });
    }
  });
});
