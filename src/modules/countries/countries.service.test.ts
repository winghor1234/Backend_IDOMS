import { COUNTRIES_BY_CONTINENT } from '@/common/geo/countries';
import { CountriesService } from '@/modules/countries/countries.service';

const service = new CountriesService();
const grouped = (search?: string) =>
  service.list({ shape: 'grouped', search }) as {
    continents: Array<{
      region: string;
      zones: Array<{ subregion: string; countries: unknown[] }>;
    }>;
  };
const flat = (search?: string) =>
  service.list({ shape: 'flat', search }) as {
    countries: Array<{ code: string }>;
  };

describe('GET /countries', () => {
  it('returns the whole world grouped, in market order', () => {
    expect(grouped().continents.map((c) => c.region)).toEqual([
      'Asia',
      'Oceania',
      'Europe',
      'Americas',
      'Africa',
      'Antarctic',
    ]);
  });

  it('flat returns the same rows in the same order', () => {
    const flatCodes = flat().countries.map((c) => c.code);
    expect(flatCodes).toHaveLength(250);
    expect(flatCodes[0]).toBe('BN'); // Brunei — first of South-Eastern Asia, A–Z
  });

  it('matches on name, official name and either ISO code', () => {
    expect(flat('laos').countries.map((c) => c.code)).toEqual(['LA']);
    expect(flat('LAO').countries.map((c) => c.code)).toEqual(['LA']);
    expect(flat("lao people's").countries.map((c) => c.code)).toEqual(['LA']);
    expect(flat('viet').countries.map((c) => c.code)).toEqual(['VN']);
  });

  it('drops a zone that the search emptied, rather than rendering an empty heading', () => {
    const res = grouped('laos');
    expect(res.continents).toHaveLength(1);
    expect(res.continents[0]?.zones).toHaveLength(1);
    expect(res.continents[0]?.zones[0]?.subregion).toBe('South-Eastern Asia');
  });

  it('a search does not mutate the shared grouped list', () => {
    // The tree is module state returned by reference on the unfiltered path. Filtering it in
    // place would corrupt every later request in the process — the kind of bug that only shows
    // up once two users search at once.
    const before = COUNTRIES_BY_CONTINENT.flatMap((g) =>
      g.zones.flatMap((z) => z.countries),
    ).length;
    grouped('laos');
    grouped('zz-no-match');
    expect(COUNTRIES_BY_CONTINENT.flatMap((g) => g.zones.flatMap((z) => z.countries))).toHaveLength(
      before,
    );
    expect(grouped().continents).toHaveLength(6);
  });

  it('an unmatched search is an empty list, not the whole world', () => {
    expect(flat('zzzz').countries).toEqual([]);
    expect(grouped('zzzz').continents).toEqual([]);
  });
});
