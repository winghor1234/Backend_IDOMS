-- Certificates are issued in ONE step (design `Cert`, user decision 2026-12-17): issuing makes
-- them valid at once, so the prepare → sign states go. A waiting certificate counts as issued
-- by whoever prepared it.
UPDATE "certificate"
SET "status" = 'ISSUED', "signed_by" = COALESCE("signed_by", "created_by"), "signed_at" = COALESCE("signed_at", "created_at")
WHERE "status" IN ('DRAFT', 'PENDING_SIGN');

-- `certificates.issue` now means issue + revoke; `certificates.sign` goes. Custom roles that could
-- sign keep that power through `issue` (system roles are re-synced by the seed).
INSERT INTO "role_permission" ("role_id", "permission_id")
SELECT rp."role_id", i."id"
FROM "role_permission" rp
JOIN "permission" s ON s."id" = rp."permission_id" AND s."code" = 'certificates.sign'
CROSS JOIN "permission" i
WHERE i."code" = 'certificates.issue'
ON CONFLICT DO NOTHING;
DELETE FROM "permission" WHERE "code" = 'certificates.sign';

-- AlterEnum
BEGIN;
CREATE TYPE "CertificateStatus_new" AS ENUM ('ISSUED', 'REVOKED');
ALTER TABLE "public"."certificate" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "certificate" ALTER COLUMN "status" TYPE "CertificateStatus_new" USING ("status"::text::"CertificateStatus_new");
ALTER TYPE "CertificateStatus" RENAME TO "CertificateStatus_old";
ALTER TYPE "CertificateStatus_new" RENAME TO "CertificateStatus";
DROP TYPE "public"."CertificateStatus_old";
ALTER TABLE "certificate" ALTER COLUMN "status" SET DEFAULT 'ISSUED';
COMMIT;

-- AlterTable: the short printed verify code, backfilled for existing certificates.
ALTER TABLE "certificate" ADD COLUMN "revoked_at" TIMESTAMP(3),
ADD COLUMN "revoked_by" BIGINT,
ADD COLUMN "verify_code" VARCHAR(16);

UPDATE "certificate"
SET "verify_code" = 'OTS-' || upper(substr(md5("verify_token"), 1, 4)) || '-' || upper(substr(md5("verify_token"), 5, 4));

ALTER TABLE "certificate" ALTER COLUMN "verify_code" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "certificate_verify_code_key" ON "certificate"("verify_code");
