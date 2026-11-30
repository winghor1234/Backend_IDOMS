-- Username sign-in, optional email, admin-set passwords.
--
-- Staff at a café often have no email, so an account may now be identified by a USERNAME
-- instead: `email` becomes optional, `username` is added (globally unique — one "username or
-- email" box on every app, no shop code), and at least one of the two must exist. Self-service
-- "forgot password" still needs an email — the reset link is the only thing that needs an
-- inbox — so an email-less account is reset by its admin.
--
-- `must_change_password` marks a password an ADMIN chose (staff create / set-password / the
-- console's temp password); the apps gate on it until the person picks their own.
--
-- No backfill: existing accounts all have an email and keep signing in with it.

-- DropIndex
DROP INDEX "user_name_email_idx";

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "must_change_password" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "username" VARCHAR(32),
ALTER COLUMN "email" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "user_username_key" ON "user"("username");

-- CreateIndex
CREATE INDEX "user_name_email_username_idx" ON "user" USING GIN ("name" gin_trgm_ops, "email" gin_trgm_ops, "username" gin_trgm_ops);

-- ── Hand-written (Prisma ignores CHECKs at diff time) ─────────────────────────────────────────

-- Every account keeps a way to sign in: an email, a username, or both.
ALTER TABLE "user" ADD CONSTRAINT "user_has_sign_in_id"
  CHECK ("email" IS NOT NULL OR "username" IS NOT NULL);

-- The canonical form common/validation/username.ts writes: lowercase, 3–32 chars of
-- a-z 0-9 . _ -, starting and ending with a letter or digit. It never contains "@", which is
-- what lets a sign-in ID be classified as email-or-username without ambiguity. A write path
-- that forgot to normalize fails here instead of creating an account nobody can type.
ALTER TABLE "user" ADD CONSTRAINT "user_username_format"
  CHECK ("username" IS NULL OR "username" ~ '^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$');

-- ── One-off: sessions of members who were already removed ─────────────────────────────────────
--
-- Removing a member only ever stamped `organization_member.deleted_at`, and nothing on the
-- request path filtered it, so a removed member's session kept working in that org. The code
-- now filters it (organization.repository.ts findUserWithMemberships) and revokes the org's
-- sessions on removal; this closes the sessions of people removed BEFORE that fix. Scoped to
-- the removed org only — their sessions in any other shop are untouched.
UPDATE "session" AS s
SET "revoked_at" = now(), "revoked_reason" = 'ADMIN'
FROM "organization_member" AS m
WHERE s."revoked_at" IS NULL
  AND s."organization_id" IS NOT NULL
  AND m."user_id" = s."user_id"
  AND m."organization_id" = s."organization_id"
  AND m."deleted_at" IS NOT NULL;
