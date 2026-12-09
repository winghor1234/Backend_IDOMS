/** The role shape returned by the roles feature (mirrors the reference RoleResponse). */
export interface RoleView {
  id: bigint;
  organization_id: bigint | null;
  name: string;
  description: string | null;
  is_system: boolean;
  is_active: boolean;
  member_count: number;
  permission_codes: string[];
  created_at: string;
}

/** A member holding a role (GET /roles/:id/members). */
export interface RoleMemberView {
  user_id: bigint;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
}

/** A permission catalog entry (for the permission-matrix UI). */
export interface PermissionView {
  id: bigint;
  code: string;
  module: string;
  description: string | null;
}
