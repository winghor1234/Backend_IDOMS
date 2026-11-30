-- Stable order for a menu's modifier groups and options.
--
-- A menu save used to delete and re-create the whole group → option tree, so `id asc` WAS the
-- authored order. Saves now update the rows in place and keep their ids (an open tab's option id
-- must keep pointing at its recipe), so the order needs a column of its own. Backfilled from the
-- id order every reader used, so nothing moves.
ALTER TABLE "modules_menu_modifier_group" ADD COLUMN "display_order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "modules_menu_modifier_group_option" ADD COLUMN "display_order" INTEGER NOT NULL DEFAULT 0;

UPDATE "modules_menu_modifier_group" AS g
SET "display_order" = s.rn
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "modules_menu_id" ORDER BY "id") - 1)::int AS rn
  FROM "modules_menu_modifier_group"
) AS s
WHERE g."id" = s."id";

UPDATE "modules_menu_modifier_group_option" AS o
SET "display_order" = s.rn
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "modules_menu_modifier_group_id" ORDER BY "id") - 1)::int AS rn
  FROM "modules_menu_modifier_group_option"
) AS s
WHERE o."id" = s."id";
