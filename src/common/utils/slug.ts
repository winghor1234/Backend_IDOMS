/**
 * URL-safe slug from arbitrary text.
 *
 * ⚠ **This is lossy for non-Latin scripts, and that is load-bearing.** It keeps only `[a-z0-9]`,
 * so a Lao name — "ເມືອງຈັນທະບູລີ" — reduces to the EMPTY string and every such value collapses
 * onto `fallback`. That is fine for organizations, whose slug an operator types by hand in the
 * create wizard, but NOT for anything derived from a name the operator never sees as a URL:
 * two Lao-named rows would land on the same slug. Callers in that position must pass a
 * distinguishing `fallback` and then uniquify.
 *
 * Never NFD-strip or transliterate Lao here as a "fix" — the result is not a name anyone
 * recognises, and it reads as mojibake to the people who actually use this product.
 */
export function slugify(value: string, fallback = 'org'): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || fallback
  );
}
