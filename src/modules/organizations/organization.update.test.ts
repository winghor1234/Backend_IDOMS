import { jest } from '@jest/globals';
import type { Request } from 'express';
import type { Organization } from '@/generated/prisma/client';
import { AuditAction } from '@/generated/prisma/client';
import {
  type AuditState,
  type FieldChange,
  type PendingAuditRow,
  createAuditState,
  runWithAuditState,
  takeAuditRows,
} from '@/common/audit';
import { NotFoundError } from '@/common/errors';
import { OrganizationStatus } from '@/config/constants';
import type { OrganizationProfilePatch, OrganizationRepository } from './organization.repository';
import { OrganizationService } from './organization.service';

/**
 * `updateProfile` against a stubbed repo, exercising the REAL audit recorder inside a
 * request-scoped buffer rather than a mock of it. Two things are being locked down:
 * what reaches the database, and what reaches the change history — and the second is
 * only meaningful if `recordAudit` and `diffRecords` are the real ones.
 *
 * Nothing here touches Postgres: the recorder buffers into the ambient AuditState, and
 * the rows are read back with `takeAuditRows` instead of being flushed.
 */

const ORG_ID = 42n;

function orgRow(overrides: Partial<Organization> = {}): Organization {
  return {
    id: ORG_ID,
    name: 'Dok Champa',
    slug: 'dok-champa',
    // Left null so `toDetail` needs no storage adapter to re-sign it.
    logo_url: null,
    brand_color: '#f54a00',
    timezone: 'Asia/Vientiane',
    locale: 'lo-LA',
    currency_code: 'LAK',
    vat_rate_bps: 0,
    prices_include_vat: true,
    business_legal_name: null,
    vat_id: null,
    billing_email: null,
    support_tier: null,
    status: OrganizationStatus.ACTIVE,
    status_reason: null,
    status_changed_at: null,
    status_changed_by_id: null,
    deletion_scheduled_at: null,
    settings: {},
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    deleted_at: null,
    ...overrides,
  } as unknown as Organization;
}

/**
 * Behaves like the real repo: `updateProfile` returns the stored row with the patch
 * applied, so `diffRecords(before, after)` sees a realistic pair rather than a
 * hand-authored "after" that could conceal a bug in what we actually send.
 */
function makeService(stored: Organization | null) {
  const findById = jest.fn(async () => stored);
  const updateProfile = jest.fn(async (_id: bigint, data: OrganizationProfilePatch) => ({
    ...(stored as Organization),
    ...data,
  }));
  const repo = { findById, updateProfile } as unknown as OrganizationRepository;

  return { service: new OrganizationService(repo), findById, updateProfile };
}

/** The recorder resolves its actor lazily off the request; a bare one yields SYSTEM. */
function fakeRequest(): Request {
  return { get: () => undefined } as unknown as Request;
}

/**
 * `PendingAuditRow.changes` is `unknown` because the column is JSON — the assertion has to
 * name the shape it expects. Doing it here keeps the cast in one place instead of at every
 * `expect`.
 */
function changedFields(row: PendingAuditRow | undefined): string[] | undefined {
  return (row?.changes as FieldChange[] | undefined)?.map((c) => c.field);
}

/** Run `fn` inside an audit buffer and hand back whatever it recorded. */
async function captureAudit<T>(fn: () => Promise<T>) {
  const state: AuditState = createAuditState(fakeRequest());
  const result = await runWithAuditState(state, fn);
  return { result, rows: takeAuditRows(state) };
}

describe('OrganizationService.updateProfile', () => {
  it('sends only the columns the PATCH carried', async () => {
    const { service, updateProfile } = makeService(orgRow());
    await service.updateProfile(ORG_ID, { name: 'Dok Champa Café' });
    expect(updateProfile).toHaveBeenCalledWith(ORG_ID, { name: 'Dok Champa Café' });
  });

  it('never forwards currency_code, slug or status even if they reach the input', async () => {
    const { service, updateProfile } = makeService(orgRow());
    await service.updateProfile(ORG_ID, {
      name: 'Dok Champa Café',
      // The schema strips these upstream; the cast asserts defence in depth here.
      currency_code: 'USD',
      slug: 'hijacked',
      status: 'SUSPENDED',
    } as never);
    const sent = updateProfile.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(['name']);
  });

  it('short-circuits an empty patch without touching the repo or the audit log', async () => {
    const { service, updateProfile } = makeService(orgRow());
    const { result, rows } = await captureAudit(() => service.updateProfile(ORG_ID, {} as never));
    expect(updateProfile).not.toHaveBeenCalled();
    expect(rows).toHaveLength(0);
    // Still answers with the current profile — a no-op is not an error.
    expect(result.name).toBe('Dok Champa');
  });

  it('throws NotFoundError when the org row is gone', async () => {
    const { service } = makeService(null);
    await expect(service.updateProfile(ORG_ID, { name: 'X' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('records one UPDATE labelled with the NEW name', async () => {
    const { service } = makeService(orgRow());
    const { rows } = await captureAudit(() =>
      service.updateProfile(ORG_ID, { name: 'Dok Champa Café' }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: AuditAction.UPDATE,
      entity_type: 'organization',
      entity_id: String(ORG_ID),
      entity_label: 'Dok Champa Café',
      summary_key: 'audit.summary.updated',
    });
  });

  it('records only the fields that actually moved', async () => {
    const { service } = makeService(orgRow({ vat_id: 'LA-123' }));
    const { rows } = await captureAudit(() =>
      service.updateProfile(ORG_ID, { name: 'Dok Champa Café', vat_id: 'LA-123' }),
    );
    expect(changedFields(rows[0])).toEqual(['name']);
  });

  it('records nothing when every submitted value equals the stored one', async () => {
    // "Dirty" is not "different" — the form enables Save the moment a key is pressed,
    // including when the user types the same value back in.
    const { service } = makeService(orgRow());
    const { rows } = await captureAudit(() =>
      service.updateProfile(ORG_ID, { name: 'Dok Champa', timezone: 'Asia/Vientiane' }),
    );
    expect(rows).toHaveLength(0);
  });

  it('clears a nullable column when the patch carries an explicit null', async () => {
    const { service, updateProfile } = makeService(orgRow({ vat_id: 'LA-123' }));
    const detail = await service.updateProfile(ORG_ID, { vat_id: null });
    expect(updateProfile).toHaveBeenCalledWith(ORG_ID, { vat_id: null });
    expect(detail.vat_id).toBeNull();
  });

  it('returns the full detail view, not the raw row', async () => {
    const { service } = makeService(orgRow());
    const detail = await service.updateProfile(ORG_ID, { name: 'Dok Champa Café' });
    expect(detail.name).toBe('Dok Champa Café');
    // Untouched columns still come back — the SPA replaces its whole cache entry.
    expect(detail.currency_code).toBe('LAK');
    expect(detail.status).toBe(OrganizationStatus.ACTIVE);
    expect(detail.created_at).toBe('2026-01-01T00:00:00.000Z');
  });
});
