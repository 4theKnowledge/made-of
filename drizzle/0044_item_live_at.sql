ALTER TABLE "items" ADD COLUMN "live_at" timestamp with time zone;--> statement-breakpoint
-- T-0792: stamp live_at when an item first goes live, whatever writes it
-- (admin publish, the item form, bulk upload, the KB's item.publish, the
-- review queue, the seed). The first date wins: unpublishing and
-- republishing keep it. The app's first trigger; it lives here because
-- every write path would otherwise have to remember to set it.
CREATE OR REPLACE FUNCTION items_stamp_live_at() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'live' AND NEW.live_at IS NULL THEN
    NEW.live_at := now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER items_live_at BEFORE INSERT OR UPDATE OF status ON "items"
  FOR EACH ROW EXECUTE FUNCTION items_stamp_live_at();
--> statement-breakpoint
-- Backfill: items already live are launch content and keep no date, except
-- those published through the KB, which take their first applied publish.
UPDATE "items" i SET "live_at" = p.applied_at
FROM (
  SELECT target, min(applied_at) AS applied_at
  FROM kb_proposals
  WHERE op = 'item.publish' AND status = 'applied' AND applied_at IS NOT NULL
  GROUP BY target
) p
WHERE i.id::text = p.target AND i.status = 'live';
