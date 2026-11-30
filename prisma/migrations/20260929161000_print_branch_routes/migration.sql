-- CreateTable
CREATE TABLE "modules_print_branch_route" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "slot" TEXT NOT NULL,
    "bridge_id" BIGINT NOT NULL,
    "printer_id" TEXT,
    "target_ip" TEXT,
    "target_port" INTEGER NOT NULL DEFAULT 9100,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_print_branch_route_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_print_branch_route_bridge_id_idx" ON "modules_print_branch_route"("bridge_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_branch_route_organization_id_branch_id_slot_key" ON "modules_print_branch_route"("organization_id", "branch_id", "slot");

-- AddForeignKey
ALTER TABLE "modules_print_branch_route" ADD CONSTRAINT "modules_print_branch_route_bridge_id_fkey" FOREIGN KEY ("bridge_id") REFERENCES "modules_print_bridge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A route names exactly ONE destination: a printer in the bridge's own registry, or a raw
-- socket. Prisma cannot express this, so it is enforced here (the request schema and the
-- service check it too, but a mocked repository would never notice a row that breaks it).
ALTER TABLE "modules_print_branch_route"
  ADD CONSTRAINT "modules_print_branch_route_one_address_chk"
  CHECK (("printer_id" IS NULL) <> ("target_ip" IS NULL));

-- The slot grammar: `RECEIPT`, or `STATION:<station type>`. The set of station types is an
-- application enum that grows without a migration, so only its SHAPE is pinned here.
ALTER TABLE "modules_print_branch_route"
  ADD CONSTRAINT "modules_print_branch_route_slot_chk"
  CHECK ("slot" ~ '^(RECEIPT|STATION:[A-Z][A-Z0-9_]*)$');
