/** Money is a decimal STRING on the wire (sums can exceed 2^53). */
export interface Money {
  total: string;
  paid: string;
  pending: string;
  outstanding: string;
}

export interface CollectionGroup extends Money {
  /** Sector code (ENERGY …) or province name; `-` = not set. */
  key: string;
  companies: number;
  chased_companies: number;
  obligations: number;
}

export interface CollectionReport {
  as_of: string;
  group: 'sector' | 'province';
  from: string | null;
  to: string | null;
  totals: Money & {
    companies: number;
    groups: number;
    obligations: number;
    paid_companies: number;
    chased_companies: number;
  };
  groups: CollectionGroup[];
}

export interface CollectionCompany extends Money {
  company: { id: bigint; name: string; tin: string };
  /** The OTHER dimension: the province when grouped by sector, and vice versa. */
  other: string;
  chased: boolean;
  obligations: {
    id: bigint;
    code: string;
    type: string;
    status: string;
    amount: string;
    paid: string;
    last_action: string | null;
    last_at: string | null;
  }[];
}

export interface CollectionDetail {
  group: 'sector' | 'province';
  key: string;
  totals: Money & { companies: number; chased_companies: number };
  companies: CollectionCompany[];
}
