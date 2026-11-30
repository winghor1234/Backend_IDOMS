import {
  COUNTRIES,
  COUNTRIES_BY_CONTINENT,
  type Country,
  type CountryContinent,
} from '@/common/geo/countries';
import type { CountriesQuery } from '@/modules/countries/countries.schema';

/**
 * The world, grouped for a picker.
 *
 * NO DATABASE AND NO TENANT. Every answer is derived from a frozen module constant, so this
 * service holds no repository and takes no organization: two callers in different orgs get
 * byte-identical responses, which is what lets the route be cached hard at the edge.
 *
 * The unfiltered answers are computed once at module load. `/countries` is a mount-time call
 * from every address form in five apps, and rebuilding a 250-row tree per request to return
 * the same bytes would be waste that only shows up under load.
 */
export class CountriesService {
  list(q: CountriesQuery): { countries: Country[] } | { continents: CountryContinent[] } {
    const term = q.search?.toLowerCase();

    if (q.shape === 'flat') {
      return { countries: term ? COUNTRIES.filter((c) => matches(c, term)) : [...COUNTRIES] };
    }
    if (!term) return { continents: CONTINENTS_UNFILTERED };

    // Rebuild rather than mutate: `COUNTRIES_BY_CONTINENT` is shared module state, and a filter
    // that spliced it would corrupt every later request in the process.
    const continents: CountryContinent[] = [];
    for (const group of COUNTRIES_BY_CONTINENT) {
      const zones = group.zones
        .map((z) => ({
          subregion: z.subregion,
          countries: z.countries.filter((c) => matches(c, term)),
        }))
        .filter((z) => z.countries.length > 0);
      if (zones.length > 0) continents.push({ region: group.region, zones });
    }
    return { continents };
  }
}

function matches(c: Country, term: string): boolean {
  return (
    c.name_en.toLowerCase().includes(term) ||
    c.official_name.toLowerCase().includes(term) ||
    c.code.toLowerCase() === term ||
    c.code3.toLowerCase() === term
  );
}

/** Deep-frozen at load: the grouped answer is returned by reference on every unfiltered call. */
const CONTINENTS_UNFILTERED: CountryContinent[] = COUNTRIES_BY_CONTINENT.map((g) => ({
  region: g.region,
  zones: g.zones.map((z) => ({ subregion: z.subregion, countries: z.countries })),
}));

export const countriesService = new CountriesService();
