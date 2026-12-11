-- The ABAC policy layer was removed: drop its permission codes (role grants cascade).
DELETE FROM "permission" WHERE "code" IN ('platform.policies.read', 'platform.policies.manage');
