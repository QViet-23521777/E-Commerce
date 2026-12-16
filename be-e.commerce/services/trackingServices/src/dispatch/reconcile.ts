import { sql } from "drizzle-orm";
import { getDb } from "../db/client";

/**
 * Brings dispatches back in line with the parcels. Needed after a rollback: the
 * older image moves, delivers and cancels parcels without touching who carries
 * them, which would leave them "being dispatched" for good. Runs at startup,
 * before the loop, and changes nothing when the data already agrees.
 */
export const reconcileDispatches = async (): Promise<void> => {
  await getDb().transaction(async (tx) => {
    // Parcels that ended, or finished or left the leg they were dispatched for.
    await tx.execute(sql`
      UPDATE dispatch_items i SET active = false
      FROM shipments s, shipment_legs l, dispatches d
      WHERE i.active AND s.id = i.shipment_id AND d.id = i.dispatch_id
        AND l.shipment_id = i.shipment_id AND l.seq = i.leg_seq
        AND (s.status IN ('delivered', 'cancelled') OR l.status = 'done'
          OR (l.status = 'in_transit' AND d.status <> 'accepted'))`);
    // A leg that has not started belongs only to whoever accepted its dispatch.
    await tx.execute(sql`
      UPDATE shipment_legs l SET carrier_id = NULL
      WHERE l.status = 'pending' AND l.carrier_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dispatch_items i JOIN dispatches d ON d.id = i.dispatch_id
        WHERE i.active AND d.status = 'accepted' AND i.shipment_id = l.shipment_id AND i.leg_seq = l.seq)`);
    // Deliveries handed out directly: the shipper on the parcel is its carrier.
    await tx.execute(sql`
      UPDATE shipment_legs l SET carrier_id = s.shipper_id FROM shipments s
      WHERE s.id = l.shipment_id AND s.status = 'out_for_delivery' AND s.shipper_id IS NOT NULL
        AND l.seq = s.current_leg_seq AND l.carrier_id IS DISTINCT FROM s.shipper_id`);
  });
};
