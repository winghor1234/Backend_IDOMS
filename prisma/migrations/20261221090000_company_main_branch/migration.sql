-- Data scope by branch (design Doc_Access): a business without a branch goes to its
-- organization's main branch (ສຳນັກງານໃຫຍ່). Organizations with no main branch keep NULL.
UPDATE "company" AS c
SET "branch_id" = b."id"
FROM "branch" AS b
WHERE c."branch_id" IS NULL
  AND b."organization_id" = c."organization_id"
  AND b."is_main" = true;
