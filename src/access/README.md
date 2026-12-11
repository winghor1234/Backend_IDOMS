# `src/access` — access-control library

A self-contained, portable authorization toolkit: authentication (JWT), RBAC
(role → permission codes) and branch scope. App code imports only from `@/access`.

## Model

Authorization is one decision seam — `can()` — layering two checks:

1. **Branch scope** — non-owners may only touch branches assigned to their
   membership (`resolveBranchWhere` clamps list queries; `can({ branchId })` gates
   point access). Owners are unscoped. (In this system everyone is unscoped.)
2. **RBAC** — the member's role must hold the permission code. Owners hold all.

Rules that depend on the record itself (status, who created it, amounts) live in the
owning module's service / `*.rules.ts`, not here.

## On a route

```ts
import { authGuard, requirePermission, getBranchScope, resolveBranchWhere } from '@/access';

// RBAC gate
router.post('/roles', authGuard, requirePermission('platform.roles.manage'), asyncHandler(ctrl.create));

// Branch-scoped list
const scope = await getBranchScope(req);
const branchWhere = resolveBranchWhere(req.query.branch_id as string | undefined, scope);
```

## Adopting in another Express app

Everything here is app-agnostic except `instance.ts`. Provide two deps and you
get the whole toolkit:

```ts
import { createAccessControl } from '@/access';

export const accessControl = createAccessControl({
  loadContext,        // (userId, orgId) => { user, organization, membership(+branch_access) }
  resolvePermissions, // (roleId) => string[]  — the codes the role grants
});
```

Permission-catalog *content* lives in `src/config/permissions.ts` (via
`definePermissionCatalog`); the mechanics live here.
