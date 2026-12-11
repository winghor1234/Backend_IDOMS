import { organizationService } from '@/modules/organizations/organization.service';
import { roleService } from '@/modules/roles/role.service';
import { createAccessControl } from './create-access-control';


export const accessControl = createAccessControl({
  loadContext: (userId, orgId) => organizationService.loadContext(userId, orgId),
  resolvePermissions: (roleId) => roleService.getPermissionCodes(roleId),
});

export const {
  ensureAuthContext,
  loadUserOrg,
  requirePermission,
  requireAnyPermission,
  getBranchScope,
  can,
  permissionCodesOf,
} = accessControl;
