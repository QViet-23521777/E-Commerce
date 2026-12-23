import { shortestPath, Edge } from "./dijkstra";
import { HubRef } from "./match";

export type PlannedLeg = {
  seq: number;
  fromHubId: string | null;
  toHubId: string | null;
  mode: "road" | "air" | "sea" | "last_mile";
  plannedMin: number;
};

const SHOP_TO_PICKUP_MIN = 120;
const LAST_MILE_MIN = 180;

export const planRoute = (pickup: HubRef, delivery: HubRef, edges: Edge[]): PlannedLeg[] => {
  const path = shortestPath(edges, pickup.id, delivery.id);
  if (!path) throw new Error("NO_ROUTE"); // i18n-ignore: internal code, caught by the consumer
  const legs: Omit<PlannedLeg, "seq">[] = [
    { fromHubId: null, toHubId: pickup.id, mode: "road", plannedMin: SHOP_TO_PICKUP_MIN },
    ...path.map((e) => ({
      fromHubId: e.from,
      toHubId: e.to,
      mode: e.mode,
      plannedMin: e.durationMin,
    })),
    { fromHubId: delivery.id, toHubId: null, mode: "last_mile" as const, plannedMin: LAST_MILE_MIN },
  ];
  return legs.map((l, i) => ({ seq: i + 1, ...l }));
};

export const computeEta = (
  now: Date,
  legs: PlannedLeg[],
  fromSeq: number,
  hubs: Map<string, HubRef>,
): Date => {
  let minutes = 0;
  for (const leg of legs) {
    if (leg.seq < fromSeq) continue;
    minutes += leg.plannedMin;
    if (leg.toHubId) minutes += hubs.get(leg.toHubId)?.handlingMin ?? 0;
  }
  return new Date(now.getTime() + minutes * 60_000);
};
