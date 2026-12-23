import polyline from "@mapbox/polyline";
import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { ScanType, hubs, shipmentLegs, shipments, trackingEvents } from "../db/schema";
import { acceptLocation } from "../gps/location";
import { ScanError, applyScan } from "../services/shipments";

type Sleep = (ms: number) => Promise<void>;
type LatLng = { lat: number; lng: number };

const MIN_SPEED = 1;
const MAX_SPEED = 3600;
const TICK_MS = 1000;
const MIN_TICKS = 5;
const STRAIGHT_POINTS = 20;

const running = new Set<string>();

const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const distKm = (a: LatLng, b: LatLng): number => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** `n` points spread evenly by distance along the path; the last one is the path's end. */
export const pointsAlong = (path: LatLng[], n: number): LatLng[] => {
  if (path.length === 0 || n <= 0) return [];
  if (path.length === 1) return Array.from({ length: n }, () => path[0]);
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + distKm(path[i - 1], path[i]));
  const total = cum[cum.length - 1];
  const out: LatLng[] = [];
  let seg = 1;
  for (let k = 1; k <= n; k++) {
    const target = (total * k) / n;
    while (seg < path.length - 1 && cum[seg] < target) seg++;
    const span = cum[seg] - cum[seg - 1];
    const t = span > 0 ? Math.min(1, Math.max(0, (target - cum[seg - 1]) / span)) : 1;
    const a = path[seg - 1];
    const b = path[seg];
    out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
  }
  return out;
};

type Snapshot = {
  s: typeof shipments.$inferSelect;
  legs: (typeof shipmentLegs.$inferSelect)[];
  handling: Map<string, number>;
  lastEvent: ScanType | null;
};

const load = async (orderId: string): Promise<Snapshot> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
  const legs = await db.select().from(shipmentLegs).where(eq(shipmentLegs.shipmentId, s.id)).orderBy(asc(shipmentLegs.seq));
  const handling = new Map((await db.select({ id: hubs.id, h: hubs.handlingMin }).from(hubs)).map((h) => [h.id, h.h]));
  const [last] = await db
    .select({ type: trackingEvents.type })
    .from(trackingEvents)
    .where(eq(trackingEvents.shipmentId, s.id))
    .orderBy(desc(trackingEvents.occurredAt), desc(trackingEvents.id))
    .limit(1);
  return { s, legs, handling, lastEvent: (last?.type as ScanType) ?? null };
};

/** The scan the system performs next and how many planned minutes pass before it. */
export const nextSystemAction = ({ s, legs, handling, lastEvent }: Snapshot): { type: ScanType; waitMin: number } | null => {
  const cur = legs.find((l) => l.seq === s.currentLegSeq);
  const next = legs.find((l) => l.seq === s.currentLegSeq + 1);
  switch (s.status) {
    case "created":
      return { type: "picked_up", waitMin: 0 };
    case "picked_up":
    case "in_transit":
      return cur ? { type: "arrived_hub", waitMin: cur.plannedMin } : null;
    case "in_customs":
      return { type: "customs_cleared", waitMin: (cur?.toHubId && handling.get(cur.toHubId)) || 0 };
    case "at_hub": {
      if (!next) return null;
      const here = next.fromHubId;
      const waitMin = lastEvent === "customs_cleared" ? 0 : ((here && handling.get(here)) || 0);
      return { type: next.mode === "last_mile" ? "out_for_delivery" : "departed_hub", waitMin };
    }
    case "out_for_delivery":
      return { type: "delivered", waitMin: 0 };
    default:
      return null;
  }
};

const lastMilePath = async ({ s, legs }: Snapshot): Promise<LatLng[]> => {
  const leg = legs.find((l) => l.seq === s.currentLegSeq);
  if (leg?.polyline) {
    const pts = polyline.decode(leg.polyline).map(([lat, lng]) => ({ lat, lng }));
    if (pts.length >= 2) return pts;
  }
  const [hub] = leg?.fromHubId ? await getDb().select().from(hubs).where(eq(hubs.id, leg.fromHubId)) : [];
  const from = hub ? { lat: hub.lat, lng: hub.lng } : { lat: s.originLat ?? 0, lng: s.originLng ?? 0 };
  const to = s.destLat !== null && s.destLng !== null ? { lat: s.destLat, lng: s.destLng } : from;
  return pointsAlong([from, to], STRAIGHT_POINTS);
};

const run = async (orderId: string, speed: number, sleep: Sleep): Promise<void> => {
  for (;;) {
    const snap = await load(orderId);
    const step = nextSystemAction(snap);
    if (!step) return;
    if (step.type === "delivered") {
      const leg = snap.legs.find((l) => l.seq === snap.s.currentLegSeq);
      const ticks = Math.max(MIN_TICKS, Math.round(((leg?.plannedMin ?? 0) * 60_000) / speed / TICK_MS));
      const path = pointsAlong(await lastMilePath(snap), ticks);
      for (const p of path) {
        await sleep(TICK_MS);
        await acceptLocation(orderId, snap.s.shipperId ?? "system", p, { simulated: true });
      }
    } else if (step.waitMin > 0) {
      await sleep((step.waitMin * 60_000) / speed);
    }
    await applyScan({
      orderId,
      type: step.type,
      actor: { id: "system", role: "system", hubId: null },
      note: "Mô phỏng", // i18n-ignore: data, the FE translates it
    });
    if (step.type === "delivered") return;
  }
};

export const startSimulation = async (
  orderId: string,
  speed: number,
  deps: { sleep?: Sleep } = {},
): Promise<void> => {
  if (!Number.isInteger(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
    throw new ScanError(400, "Tốc độ mô phỏng phải là số nguyên từ 1 đến 3600");
  }
  if (running.has(orderId)) throw new ScanError(409, "Đơn hàng đang được mô phỏng");
  running.add(orderId);
  try {
    const [s] = await getDb().select().from(shipments).where(eq(shipments.orderId, orderId));
    if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
    if (s.status === "delivered" || s.status === "cancelled") {
      throw new ScanError(409, "Đơn hàng đã kết thúc, không thể mô phỏng");
    }
    await getDb().update(shipments).set({ simSpeed: speed }).where(eq(shipments.id, s.id));
  } catch (e) {
    running.delete(orderId);
    throw e;
  }
  void run(orderId, speed, deps.sleep ?? realSleep)
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.log(`[tracking] simulation of order ${orderId} ended: ${msg}`);
    })
    .finally(async () => {
      try {
        await getDb().update(shipments).set({ simSpeed: null }).where(eq(shipments.orderId, orderId));
      } catch (e) {
        console.error(`[tracking] could not clear sim_speed of order ${orderId}:`, (e as Error).message);
      }
      running.delete(orderId);
    });
};

/** Test hook: resolves once no runner is active for the order. */
export const isSimulating = (orderId: string) => running.has(orderId);
