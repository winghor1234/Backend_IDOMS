-- Drop the pack's kitchen station.
--
-- It was a free-text label to filter and display by; nothing ever routed on it — the column's own
-- docblock said so — so removing it changes no behaviour. Three rows carried a value
-- (COFFEE / BAR / HOT); they are display labels, not references, and nothing reads them back.
--
-- A station belongs to the DISH, which `resolveLineStations` already answers from the menu and the
-- branch. Asking again on the pack invited a second, contradictory answer that no code consulted.
ALTER TABLE "modules_inventory_sub_item" DROP COLUMN "station_type";
