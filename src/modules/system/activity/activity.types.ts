import type { AuditAction, AuditActorType, AuditSeverity } from '@/generated/prisma/client';
import type { FieldChange } from '@/common/audit';
import type { ClientView, DeviceView, NetworkView } from '@/common/utils/device-view';

/** Who made the change, as it was recorded at the time. */
export interface ActivityActor {
  id: string | null;
  type: AuditActorType;
  name: string | null;
  email: string | null;
  role: string | null;
  is_staff: boolean;
}

/** What was changed, with the link needed to go and look at it. */
export interface ActivityEntity {
  type: string;
  id: string | null;
  label: string | null;
  /** Portal path for the record, or null when this type has no page of its own. */
  url: string | null;
}

/**
 * One row in the Activity list.
 *
 * Carries everything the list needs to render a full sentence — actor, entity, the
 * changed values — so scrolling the page costs one query, not one per row. The request
 * block is what the UI keeps folded away under "technical details".
 */
export interface ActivityItem {
  id: string;
  action: AuditAction;
  severity: AuditSeverity;
  actor: ActivityActor;
  entity: ActivityEntity;
  branch: { id: string | null; name: string | null };
  /** i18n key + params, never a baked sentence — the portal ships 5 languages. */
  summary_key: string | null;
  summary_params: Record<string, unknown> | null;
  changes: FieldChange[];
  is_reversible: boolean;
  /**
   * Just enough device for a row icon — "was this a phone or a desktop?".
   * The full device block costs a label build per row and is detail-only.
   */
  device_type: string | null;
  /** Which sign-in this happened in; null for system/cron and for failed sign-ins. */
  session_id: string | null;
  created_at: string;
}

/** The detail pane adds the full snapshots and the request metadata. */
export interface ActivityDetail extends ActivityItem {
  old_value: unknown;
  new_value: unknown;
  /**
   * `ip` and `user_agent` are NOT here — they live in `network`/`device`, which is
   * where a reader looks for them. `request` is the engineering half: what was called,
   * what came back, how long it took.
   */
  request: {
    id: string | null;
    method: string | null;
    path: string | null;
    status_code: number | null;
    duration_ms: number | null;
  };
  /** Derived from the stored UA/IP, so rows written years ago read as well as new ones. */
  device: DeviceView;
  network: NetworkView;
  client: ClientView;
  /**
   * The sign-in this happened in. Null for SYSTEM/cron rows, API keys and failed
   * sign-ins — and also when the session row is gone, since `session_id` is a loose
   * bigint with no FK precisely so a signed-out session doesn't erase its own history.
   */
  session: {
    id: string;
    login_method: string | null;
    started_at: string;
    is_current: boolean;
    /** How many recorded changes belong to this sign-in, including this one. */
    event_count: number;
  } | null;
  /** Everything else recorded in the same request — "what else changed in that save". */
  related_in_request: ActivityItem[];
}

/** The four tiles above the list. Computed under the SAME filters as the list. */
export interface ActivityStats {
  total: number;
  today: number;
  actors: number;
  deletions: number;
  /** severity WARNING or CRITICAL — the "worth a look" tile. */
  needs_attention: number;
}

export interface ActivityFacet {
  value: string;
  count: number;
  /** Present for actor facets so the filter can show a name, not an id. */
  label?: string | null;
}

/** Options for the filter dropdowns, with counts, under the current filters. */
export interface ActivityFacets {
  actions: ActivityFacet[];
  severities: ActivityFacet[];
  entity_types: ActivityFacet[];
  actors: ActivityFacet[];
  branches: ActivityFacet[];
}

/** A keyset page. `next_cursor` is null when there is nothing more. */
export interface ActivityPage {
  items: ActivityItem[];
  next_cursor: string | null;
  has_more: boolean;
  /** Total under the current filters, for the header count. */
  total: number;
}
