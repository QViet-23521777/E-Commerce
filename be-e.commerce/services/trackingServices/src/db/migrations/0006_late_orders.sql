ALTER TABLE "agent_notes" DROP CONSTRAINT "agent_notes_kind_valid";--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "promised_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_notes" ADD CONSTRAINT "agent_notes_kind_valid" CHECK (kind IN ('retried', 'asked_driver', 'asked_on_duty', 'needs_more', 'advice', 'auto_sent', 'grouped', 'late'));--> statement-breakpoint
-- Older orders get the promise routing/promise.ts would have given them.
UPDATE "shipments" s SET "promised_at" =
  (date_trunc('day', s.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh') + make_interval(days => r.days + 1)) AT TIME ZONE 'Asia/Ho_Chi_Minh' - interval '1 millisecond'
FROM (
  SELECT l.shipment_id,
    CASE
      WHEN min(a.country) <> min(b.country) THEN 7
      WHEN min(a.province) = min(b.province) THEN 1
      WHEN coalesce(sum(k.distance_km), 0) <= 350 THEN 3
      ELSE 5
    END AS days
  FROM "shipment_legs" l
  LEFT JOIN "hubs" a ON a.id = l.to_hub_id AND l.from_hub_id IS NULL
  LEFT JOIN "hubs" b ON b.id = l.from_hub_id AND l.to_hub_id IS NULL
  LEFT JOIN "hub_links" k ON k.from_hub_id = l.from_hub_id AND k.to_hub_id = l.to_hub_id
  GROUP BY l.shipment_id
  HAVING count(a.id) = 1 AND count(b.id) = 1
) r
WHERE r.shipment_id = s.id;
