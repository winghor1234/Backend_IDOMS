import { PG_CHANNEL, isBrokerConnected, publishToBroker } from './pg-broker';

/**
 * Unit-level guarantees for the broker. Cross-process delivery is verified separately against
 * a real database; what matters here is that the FALLBACK path is honest — a bus that silently
 * drops events when the broker is down would be worse than the single-process bus it replaced.
 */

describe('publishToBroker', () => {
  /*
   * The contract every caller depends on: `false` means "deliver this locally instead", so a
   * disconnected broker degrades to exactly the old in-process behaviour rather than dropping
   * the event on the floor.
   */
  it('reports failure rather than throwing when the broker is not connected', () => {
    expect(isBrokerConnected()).toBe(false);
    expect(publishToBroker('notify:branch:1', { type: 'example.updated' })).toBe(false);
  });

  it('never throws on an unserialisable payload', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    // Not connected, so it short-circuits before serialising — the assertion is that the
    // publish surface stays fire-and-forget no matter what a caller hands it.
    expect(() => publishToBroker('notify:branch:1', cyclic)).not.toThrow();
  });
});

describe('PG_CHANNEL', () => {
  /*
   * Logical channels carry ids (`notify:branch:42`) and are neither valid Postgres identifiers
   * nor bounded by the 63-byte limit, so everything is multiplexed over ONE physical channel
   * with the real name inside the payload. If this ever became dynamic, LISTEN would have to
   * be re-issued per branch and the identifier quoted — hence the assertion.
   */
  it('is a single static, identifier-safe channel name', () => {
    expect(PG_CHANNEL).toMatch(/^[a-z_][a-z0-9_]*$/);
    expect(PG_CHANNEL.length).toBeLessThanOrEqual(63);
  });
});
