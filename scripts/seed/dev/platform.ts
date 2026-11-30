import type { PrismaClient } from '@/generated/prisma/client';
import { AuditAction, AuditSeverity } from '@/generated/prisma/client';
import { AUDIT_ENTITY } from '@/common/audit';
import { pick, range, daysAgo } from './generate';
import type { SeededOrg } from './organizations';
import { remember, resolveByNaturalKey } from './registry';

type AuditValue = Record<string, string> | null;

/**
 * Platform features for the admin-portal pages: notifications, audit logs, notification
 * preferences, and API keys — every model ≥20 rows.
 *
 * Per-org models (API keys) loop ALL `orgIds` so they clear 20; the flagship owner
 * carries a deep notification/audit history. Idempotent as the originals were.
 */
export async function seedPlatform(
  prisma: PrismaClient,
  demoOrgId: bigint,
  ownerId: bigint,
  orgIds: Map<string, SeededOrg>,
  userIds: bigint[],
): Promise<void> {
  // ── Notifications (owner inbox, ≥20) — findFirst on title ──────────────────────
  const NOTIF_TYPES = ['system', 'member_invite', 'security'];
  const notifTitles = [
    'ຍິນດີຕ້ອນຮັບ (Welcome)', 'ເຊີນສະມາຊິກໃໝ່ (New teammate invited)', 'ເຂົ້າສູ່ລະບົບຈາກອຸປະກອນໃໝ່ (New device signed in)',
    'ອັບເດດຂໍ້ມູນອົງກອນ (Organization updated)', 'ເພີ່ມສາຂາໃໝ່ (Branch added)', 'ປ່ຽນບົດບາດ (Role changed)',
    'ສະມາຊິກຍອມຮັບຄຳເຊີນ (Invitation accepted)', 'ອັບເດດອັດຕາແລກປ່ຽນ (Exchange rate updated)', 'ລີເຊັດລະຫັດຜ່ານ (Password reset)',
    'ສ້າງ API key ໃໝ່ (API key created)',
  ];
  let notifs = 0;
  for (const i of range(22)) {
    const title = `${pick(notifTitles, i)} #${i + 1}`;
    await resolveByNaturalKey(`notif_demo_${i + 1}`, {
      find: () => prisma.notification.findFirst({ where: { user_id: ownerId, organization_id: demoOrgId, title } }),
      update: (id) => prisma.notification.update({ where: { id }, data: { read_at: i % 3 === 0 ? daysAgo(i) : null, deleted_at: null } }),
      create: () => prisma.notification.create({ data: { user_id: ownerId, organization_id: demoOrgId, type: pick(NOTIF_TYPES, i), title, body: 'ລາຍລະອຽດການແຈ້ງເຕືອນ (Notification details).', link: pick(['/users', '/roles', '/platform/branches', '/settings', null], i), read_at: i % 3 === 0 ? daysAgo(i) : null, channel: 'IN_APP', delivered_at: daysAgo(i) } }),
    });
    notifs += 1;
  }

  // ── Audit logs (≥20) — findFirst on (action, entity_id) ───────────────────────
  // Shaped like rows the recorder actually writes — a label, a field-level diff and an
  // i18n summary key — so the Activity screen has something honest to render in dev.
  type AuditFixture = {
    action: AuditAction;
    entity_type: string;
    label: string;
    method: string;
    path: string;
    status: number;
    severity?: AuditSeverity;
    summary_key?: string;
    changes?: { field: string; from: unknown; to: unknown }[];
  };
  const AUDIT: AuditFixture[] = [
    { action: AuditAction.CREATE, entity_type: AUDIT_ENTITY.ORGANIZATION_MEMBER, label: 'noy@example.com',
      method: 'POST', path: '/api/v1/users', status: 201, summary_key: 'audit.summary.member_invited' },
    { action: AuditAction.PERMISSION_GRANT, entity_type: AUDIT_ENTITY.ROLE, label: 'Manager',
      method: 'PATCH', path: '/api/v1/roles', status: 200, severity: AuditSeverity.CRITICAL,
      summary_key: 'audit.summary.permission_granted',
      changes: [{ field: 'permissions', from: null, to: 'platform.users.manage' }] },
    { action: AuditAction.CREATE, entity_type: AUDIT_ENTITY.PROJECT, label: 'PRJ-0001 ເຂື່ອນໄຟຟ້າ ນ້ຳງື່ມ 5',
      method: 'POST', path: '/api/v1/projects', status: 201 },
    { action: AuditAction.UPDATE, entity_type: AUDIT_ENTITY.COMPANY, label: 'ບໍລິສັດ ແສງດາວ ຈຳກັດ',
      method: 'PATCH', path: '/api/v1/companies', status: 200,
      changes: [{ field: 'phone', from: '020 5555 1234', to: '020 5555 9999' }] },
    { action: AuditAction.LOGIN, entity_type: AUDIT_ENTITY.SESSION, label: 'owner@demo.test',
      method: 'POST', path: '/api/v1/auth/login', status: 200 },
    { action: AuditAction.DELETE, entity_type: AUDIT_ENTITY.PROJECT, label: 'PRJ-0009 (draft)',
      method: 'DELETE', path: '/api/v1/projects', status: 204,
      severity: AuditSeverity.WARNING, summary_key: 'audit.summary.deleted' },
    { action: AuditAction.UPDATE, entity_type: AUDIT_ENTITY.ORGANIZATION, label: 'Demo Organization',
      method: 'PATCH', path: '/api/v1/organizations/me', status: 200 },
  ];
  let audits = 0;
  for (const i of range(22)) {
    const a = pick(AUDIT, i);
    const entityId = `${a.entity_type}_${i + 1}`;
    const oldV: AuditValue = i % 2 === 0 ? { status: 'OLD' } : null;
    const newV: AuditValue = { status: 'NEW' };
    await resolveByNaturalKey(`audit_demo_${i + 1}`, {
      find: () => prisma.auditLog.findFirst({ where: { organization_id: demoOrgId, action: a.action, entity_id: entityId } }),
      update: (id) => prisma.auditLog.update({ where: { id }, data: { status_code: a.status, duration_ms: 30 + i } }),
      create: () => prisma.auditLog.create({ data: { organization_id: demoOrgId, actor_user_id: ownerId, actor_name: 'Owner Demo', actor_email: 'owner@demo.test', actor_role: 'Owner', action: a.action, severity: a.severity ?? AuditSeverity.INFO, entity_type: a.entity_type, entity_id: entityId, entity_label: a.label, summary_key: a.summary_key ?? null, changes: (a.changes ?? undefined) as never, is_reversible: Boolean(a.changes && a.action === AuditAction.UPDATE), old_value: oldV ?? undefined, new_value: newV, http_method: a.method, endpoint_path: a.path, status_code: a.status, duration_ms: 30 + i, is_staff_action: i % 4 === 0, created_at: daysAgo(i) } }),
    });
    audits += 1;
  }

  // ── Notification preferences (≥20): several users × (type, channel) ────────────
  const PREF_TYPES = ['system', 'member_invite', 'security'];
  const CHANNELS = ['EMAIL', 'IN_APP'];
  let prefs = 0;
  for (const [ui, userId] of userIds.slice(0, 12).entries()) {
    for (const ci of range(2)) {
      const type = pick(PREF_TYPES, ui + ci);
      const channel = pick(CHANNELS, ci);
      const pref = await prisma.notificationPreference.upsert({
        where: { user_id_organization_id_type_channel: { user_id: userId, organization_id: demoOrgId, type, channel } },
        update: { enabled: (ui + ci) % 3 !== 0 },
        create: { user_id: userId, organization_id: demoOrgId, type, channel, enabled: (ui + ci) % 3 !== 0 },
      });
      remember(`notifpref_${ui}_${ci}`, pref.id);
      prefs += 1;
    }
  }

  // ── API keys: one per org (≥20) — upsert on (org, name) ────────────────────────
  let apiKeys = 0;
  for (const [, org] of orgIds) {
    const name = `Integration key (${org.slug})`;
    const apiKey = await prisma.apiKey.upsert({
      where: { organization_id_name: { organization_id: org.orgId, name } },
      update: {},
      create: { organization_id: org.orgId, user_id: ownerId, name, key_prefix: `ak_${org.slug.slice(0, 4)}`, key_hash: `seed-hash-${org.slug}`, scopes: ['read'] },
    });
    remember(`apikey_${org.slug}`, apiKey.id);
    apiKeys += 1;
  }

  console.log(`  ✓ platform: ${notifs} notifications, ${audits} audit logs, ${prefs} notif prefs, ${apiKeys} API keys`);
}
