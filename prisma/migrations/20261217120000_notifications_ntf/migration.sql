-- CreateEnum
CREATE TYPE "MessageCategory" AS ENUM ('OBLIGATION', 'ASSESSMENT', 'REPORT');

-- CreateEnum
CREATE TYPE "MessageSource" AS ENUM ('RULE', 'MANUAL');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('SCHEDULED', 'QUEUED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');

-- DropForeignKey
ALTER TABLE "obligation_reminder" DROP CONSTRAINT "obligation_reminder_obligation_id_fkey";

-- DropForeignKey
ALTER TABLE "obligation_reminder" DROP CONSTRAINT "obligation_reminder_template_id_fkey";

-- DropIndex
DROP INDEX "message_template_organization_id_code_channel_key";

-- AlterTable
ALTER TABLE "message_template" DROP COLUMN "channel",
ADD COLUMN     "category" "MessageCategory" NOT NULL DEFAULT 'OBLIGATION',
ALTER COLUMN "code" DROP NOT NULL,
ALTER COLUMN "name" SET DATA TYPE VARCHAR(120),
ALTER COLUMN "subject" SET DATA TYPE VARCHAR(200);

-- AlterTable (old fixed-point rules are replaced by the Ntf defaults below)
DELETE FROM "reminder_rule";
ALTER TABLE "reminder_rule" DROP COLUMN "template_code",
ADD COLUMN     "template_id" BIGINT NOT NULL;


-- CreateTable
CREATE TABLE "outbound_message" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "category" "MessageCategory" NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "source" "MessageSource" NOT NULL,
    "company_id" BIGINT,
    "obligation_id" BIGINT,
    "rule_id" BIGINT,
    "template_id" BIGINT,
    "recipient_name" VARCHAR(200) NOT NULL,
    "contact_name" VARCHAR(200),
    "address" VARCHAR(320) NOT NULL DEFAULT '',
    "subject" VARCHAR(200),
    "body" TEXT NOT NULL,
    "ref" VARCHAR(64),
    "status" "MessageStatus" NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "next_attempt_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retry_base" INTEGER NOT NULL DEFAULT 0,
    "error_code" VARCHAR(40),
    "error" VARCHAR(500),
    "dedupe_key" VARCHAR(200),
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbound_message_attempt" (
    "id" BIGSERIAL NOT NULL,
    "message_id" BIGINT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "error_code" VARCHAR(40),
    "error" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_message_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_setting" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL DEFAULT '{}',
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_setting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbound_message_organization_id_status_idx" ON "outbound_message"("organization_id", "status");

-- CreateIndex
CREATE INDEX "outbound_message_organization_id_created_at_idx" ON "outbound_message"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "outbound_message_status_next_attempt_at_idx" ON "outbound_message"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "outbound_message_obligation_id_idx" ON "outbound_message"("obligation_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbound_message_organization_id_code_key" ON "outbound_message"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "outbound_message_organization_id_dedupe_key_key" ON "outbound_message"("organization_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "outbound_message_attempt_message_id_idx" ON "outbound_message_attempt"("message_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_setting_organization_id_channel_key" ON "channel_setting"("organization_id", "channel");

-- CreateIndex
CREATE INDEX "message_template_organization_id_deleted_at_idx" ON "message_template"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_template_organization_id_code_key" ON "message_template"("organization_id", "code");

-- AddForeignKey
ALTER TABLE "reminder_rule" ADD CONSTRAINT "reminder_rule_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbound_message" ADD CONSTRAINT "outbound_message_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbound_message" ADD CONSTRAINT "outbound_message_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbound_message" ADD CONSTRAINT "outbound_message_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "reminder_rule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbound_message" ADD CONSTRAINT "outbound_message_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbound_message_attempt" ADD CONSTRAINT "outbound_message_attempt_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "outbound_message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─── Data: built-in templates + the design's default rules for every organization ───
INSERT INTO "message_template" ("organization_id", "code", "name", "category", "subject", "body", "updated_at")
SELECT o.id, t.code, t.name, t.category::"MessageCategory", t.subject, t.body, CURRENT_TIMESTAMP
FROM "organization" o
CROSS JOIN (VALUES
  ('BEFORE_DUE', 'ເຕືອນກ່ອນຄົບກຳນົດຊຳລະ', 'OBLIGATION', 'ເຕືອນກຳນົດຊຳລະ {ເລກພັນທະ}',
   'ຮຽນ {ຜູ້ຕິດຕໍ່}, ພັນທະ {ເລກພັນທະ} ຍອດ {ຍອດເງິນ} ຈະຄົບກຳນົດວັນທີ {ວັນຄົບກຳນົດ} (ເຫຼືອ {ເຫຼືອ}).'),
  ('OVERDUE', 'ແຈ້ງເກີນກຳນົດ', 'OBLIGATION', 'ພັນທະ {ເລກພັນທະ} ເກີນກຳນົດ',
   '{ຊື່ທຸລະກິດ}: ພັນທະ {ເລກພັນທະ} ຍອດ {ຍອດເງິນ} ເກີນກຳນົດ {ວັນຄົບກຳນົດ}. ກະລຸນາຊຳລະໂດຍໄວ.'),
  ('LICENSE_EXPIRY', 'ເຕືອນໃບອະນຸຍາດໃກ້ໝົດອາຍຸ', 'OBLIGATION', 'ໃບອະນຸຍາດ {ເລກພັນທະ} ໃກ້ໝົດອາຍຸ',
   'ຮຽນ {ຜູ້ຕິດຕໍ່}, ໃບອະນຸຍາດ {ເລກພັນທະ} ຂອງ {ຊື່ທຸລະກິດ} ຈະໝົດອາຍຸວັນທີ {ວັນຄົບກຳນົດ}. ກະລຸນາຕໍ່ອາຍຸກ່ອນກຳນົດ.'),
  ('ASSESSMENT_RESULT', 'ຜົນການປະເມີນ', 'ASSESSMENT', 'ຜົນການປະເມີນຂອງ {ຊື່ທຸລະກິດ}',
   'ຜົນການປະເມີນຂອງ {ຊື່ທຸລະກິດ} ອອກແລ້ວ. ເບິ່ງລາຍລະອຽດກັບເຈົ້າໜ້າທີ່.'),
  ('REPORT_RECEIVED', 'ຮັບບົດລາຍງານແລ້ວ', 'REPORT', 'ໄດ້ຮັບບົດລາຍງານແລ້ວ',
   'ກົມໄດ້ຮັບບົດລາຍງານຂອງ {ຊື່ທຸລະກິດ} ແລ້ວ. ຜົນການກວດຈະແຈ້ງພາຍຫຼັງ.')
) AS t(code, name, category, subject, body)
ON CONFLICT DO NOTHING;

INSERT INTO "reminder_rule" ("organization_id", "event", "offset_days", "channels", "template_id", "is_active", "updated_at")
SELECT mt.organization_id, 'PAYMENT_DUE', r.offset_days, r.channels::"MessageChannel"[], mt.id, true, CURRENT_TIMESTAMP
FROM (VALUES
  (30, '{EMAIL}', 'BEFORE_DUE'), (7, '{SMS,EMAIL}', 'BEFORE_DUE'), (1, '{SMS}', 'BEFORE_DUE'),
  (-3, '{SMS,EMAIL}', 'OVERDUE'), (-14, '{SMS,EMAIL}', 'OVERDUE')
) AS r(offset_days, channels, code)
JOIN "message_template" mt ON mt.code = r.code
ON CONFLICT DO NOTHING;

-- ─── Data: the old email reminders become sent messages (in-app staff notes are not customer messages) ───
WITH old AS (
  SELECT r.*, row_number() OVER (PARTITION BY r.organization_id, to_char(r.created_at, 'YYMM') ORDER BY r.id) AS n
  FROM "obligation_reminder" r
  WHERE r.channel = 'EMAIL'
)
INSERT INTO "outbound_message" ("organization_id", "code", "category", "channel", "source", "company_id", "obligation_id",
  "rule_id", "template_id", "recipient_name", "address", "subject", "body", "ref", "status", "scheduled_at", "sent_at",
  "attempts", "error_code", "error", "dedupe_key", "created_at", "updated_at")
SELECT old.organization_id,
  'NTF-' || to_char(old.created_at, 'YYMM') || '-' || lpad(old.n::text, 4, '0'),
  'OBLIGATION', 'EMAIL', 'RULE', p.company_id, old.obligation_id, NULL, NULL, c.name,
  CASE WHEN old.recipient = '-' THEN '' ELSE old.recipient END,
  'ແຈ້ງເຕືອນພັນທະ ' || ob.code,
  'ພັນທະ ' || ob.code || ' (ເຕືອນ ' || old.offset_days || ' ມື້)',
  ob.code,
  CASE WHEN old.status = 'SENT' THEN 'SENT' ELSE 'FAILED' END::"MessageStatus",
  old.created_at, old.sent_at,
  CASE WHEN old.status = 'SENT' THEN 1 ELSE old.attempts END,
  CASE WHEN old.status = 'SENT' THEN NULL WHEN old.recipient = '-' THEN 'NO_ADDRESS' ELSE 'SEND_ERROR' END,
  old.error,
  'O:' || old.obligation_id || ':' || old.offset_days || ':EMAIL:' || old.recipient,
  old.created_at, old.created_at
FROM old
JOIN "obligation" ob ON ob.id = old.obligation_id
JOIN "project" p ON p.id = ob.project_id
JOIN "company" c ON c.id = p.company_id;

INSERT INTO "document_sequence" ("organization_id", "doc_type", "period_key", "last_no")
SELECT organization_id, 'NTF', substr(code, 5, 4), count(*)::int
FROM "outbound_message"
GROUP BY organization_id, substr(code, 5, 4)
ON CONFLICT ("organization_id", "doc_type", "period_key") DO UPDATE SET "last_no" = GREATEST("document_sequence"."last_no", EXCLUDED."last_no");

-- DropTable
DROP TABLE "obligation_reminder";

-- DropEnum
DROP TYPE "DeliveryStatus";

-- DropEnum
DROP TYPE "ReminderChannel";
