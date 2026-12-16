import { eq, sql } from "drizzle-orm";
import { getDb } from "../../db/client";
import { hubs, shipmentLegs, shipments, shippers } from "../../db/schema";
import { getGpsStore } from "../../gps/store";
import { setSellerAddressLookup } from "../../lookup/seller";
import { applyScan, createShipmentForOrder, now } from "../../services/shipments";
import { DriverRow } from "../../dispatch/drivers";
import { acceptOffer, createDispatch } from "../../dispatch/engine";
import type { ScanType } from "../../db/schema";

export const rows = async (q: string) => (await getDb().execute(sql.raw(q))).rows as any[];

const SHOP: Record<string, string> = { "HCM-Q7": "Quận 7, TP. Hồ Chí Minh", DNAI: "Biên Hòa, Đồng Nai" };

/** A parcel from a shop near `shop` to `city`, moved by the system to rest at `atHub` (or left at the shop). */
export const makeParcel = async (orderId: string, o: { city?: string; shop?: string; atHub?: string } = {}): Promise<void> => {
  setSellerAddressLookup(async () => SHOP[o.shop ?? "HCM-Q7"]);
  await createShipmentForOrder({
    eventId: `e-${orderId}`,
    type: "order.processing",
    orderId,
    buyerId: "buyer1",
    sellerIds: ["seller1"],
    shipping: { fullName: "A", phone: "1", line1: "12 Đường Bí Mật", city: o.city ?? "Hà Nội", lat: 21.03, lng: 105.8 },
    occurredAt: new Date().toISOString(),
  });
  if (o.atHub) await moveTo(orderId, o.atHub);
};

const NEXT: Record<string, ScanType> = { created: "picked_up", picked_up: "arrived_hub", in_transit: "arrived_hub", in_customs: "customs_cleared", at_hub: "departed_hub" };

/** Moves a parcel with system scans until it rests at the hub. */
export const moveTo = async (orderId: string, hub: string): Promise<void> => {
  const db = getDb();
  for (let i = 0; i < 20; i++) {
    const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
    if (s.status === "at_hub") {
      const [leg] = await db
        .select({ code: hubs.code })
        .from(shipmentLegs)
        .innerJoin(hubs, eq(hubs.id, shipmentLegs.toHubId))
        .where(sql`${shipmentLegs.shipmentId} = ${s.id} AND ${shipmentLegs.seq} = ${s.currentLegSeq}`);
      if (leg.code === hub) return;
    }
    await applyScan({ orderId, type: NEXT[s.status], actor: { id: "system", role: "system", hubId: null } });
  }
  throw new Error(`${orderId} never reached ${hub}`);
};

/** An on-duty driver; `km` places them that far north of the hub, `busy` gives them parcels to carry. */
export const makeDriver = async (
  id: string,
  hub: string,
  o: Partial<DriverRow> & { km?: number; busy?: number; to?: string } = {},
): Promise<void> => {
  const db = getDb();
  const { km, busy, to, ...cols } = o;
  const [h] = await db.select().from(hubs).where(eq(hubs.code, hub));
  await db
    .insert(shippers)
    .values({ userId: id, hubId: h.id, code: id.toUpperCase(), onDuty: true, ...cols })
    .onConflictDoNothing();
  if (km !== undefined) await place(id, hub, km);
  if (busy) await load(id, busy, to);
};

export const place = async (id: string, hub: string, km: number): Promise<void> => {
  const [h] = await getDb().select().from(hubs).where(eq(hubs.code, hub));
  await getGpsStore().setDriver(id, { lat: h.lat + km / 111, lng: h.lng, accuracy: null, at: now().toISOString() });
};

let seq = 0;
/** Gives the driver `n` made-up parcels on the road to `toHub` (a hub no test uses when omitted). */
export const load = async (id: string, n: number, toHub = "BMT"): Promise<void> => {
  await getDb().execute(sql`WITH s AS (INSERT INTO shipments (order_id, status) SELECT ${`load-${id}-${++seq}-`} || g, 'in_transit'
      FROM generate_series(1, ${n}::int) g RETURNING id)
    INSERT INTO shipment_legs (shipment_id, seq, to_hub_id, mode, status, planned_min, carrier_id)
    SELECT s.id, 1, h.id, 'road', 'in_transit', 1, ${id} FROM s, hubs h WHERE h.code = ${toHub}`);
  await getDb().execute(sql`UPDATE shippers SET load_base = load_base + ${n} WHERE user_id = ${id}`);
};

/** Everything a driver held is finished. */
export const unload = (id: string) =>
  getDb().execute(sql`UPDATE shipment_legs SET carrier_done_at = now() WHERE carrier_id = ${id}`);

/** The staff member's parcels, offered to and accepted by `driver` of the same hub. */
export const giveTo = async (driver: string, orderIds: string[], staff: string, hub: string): Promise<string> => {
  await makeDriver(driver, hub);
  await getDb().execute(sql`UPDATE shippers SET on_duty = true WHERE user_id = ${driver}`);
  const d = await createDispatch(staff, orderIds, driver);
  await acceptOffer((await openOffer(d.id))!.id, driver);
  return d.id;
};

export const openOffer = async (
  dispatchId: string,
): Promise<{ id: string; driver_id: string; was_busy: boolean; expires_at: Date; created_at: Date } | undefined> =>
  (await getDb().execute(sql`SELECT * FROM dispatch_offers WHERE dispatch_id = ${dispatchId} AND status = 'open'`)).rows[0] as any;
