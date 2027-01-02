import { and, asc, eq, gt, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchOffers, dispatches, shipments } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { UUID, bad, insertNote, shortText } from "./agent";
import { driverState, mayCarry } from "./rules";
import { AGENT, borrowLocked, reasonCols, retryLocked, whyOf } from "./engine";
import { pushChange, staffOf, type Tx } from "./log";
import { couriersOf, loadPeople, lockParcels, replaceLoad, roomOf, withinLimits } from "./planning";
import { fillVehicles, roadKm } from "./planner";
import { type Lender, lendersFor, loadOf, refusedThese, stopOf, toldBy } from "./recall";
import { Areas, Fit, Person, Refusal, Verdict, fitLoads } from "./refusals";

// What to do with a load nobody took: divide it by direction or into smaller
// ones, wait for whoever said "later", or ask free shippers of nearby hubs. A
// load for one shop or one hub has no directions, and its drivers are not lent. The server works out what is possible and does it; the assistant
// only chooses. It never sees a place, a name or an order.

const MAX_TRIES = 3;
/** More parcels than this are left to the other ways of dividing. */
const MAX_STOPS = 60;
const MAX_REASON = 500;
const MIN = 60_000;
const SOON_MIN = 30;
const LATEST_MIN = 60;
/** Time it takes to get going after waiting; a parcel due before that cannot wait. */
const START_MIN = 45;
/** Without any "no", other hubs are asked only after this long: their own people may just be busy. */
const PATIENCE_MS = 10 * MIN;
const MAX_JOBS = 20;

type DispatchRow = typeof dispatches.$inferSelect;
export type NextKind = "areas" | "smaller" | "wait" | "borrow";
type Step = { kind: NextKind; fit?: Fit; waitMin: number | null };
export type NextJob = {
  dispatchId: string;
  hubId: string;
  count: number;
  km: number;
  spread: boolean;
  areas: Areas;
  refusals: { driverCode: string | null; reason: Refusal["reason"] | null; value: number | null; area: Refusal["area"]; verdict: Verdict; usual: number | null }[];
  unread: { offerId: string; text: string }[];
  options: { kind: NextKind; loads: { driverCode: string | null; count: number; km: number }[]; left: number; km: number; waitMin: number | null; lenders: number }[];
};

/** A phone number or an order number says nothing about why. */
export const masked = (text: string): string => text.replace(/\d(?:[\s.\-]?\d){5,}/g, "[số]");

const mine = (d: DispatchRow, when: Date) =>
  d.status === "waiting" && d.createdBy === AGENT && (!d.nextAt || d.nextAt <= when);

/** `joining`: others of this hub are being asked out anyway, so this one need not wait for its own people first. */
const look = async (tx: Tx, d: DispatchRow, joining = false) => {
  const when = now();
  const at = when.getTime();
  const { hub, parcels, stops, facts } = await loadOf(tx, d, when);
  const pin = await pinFinder(tx);
  const toBuyers = d.legKind === "last_mile";
  const team = (await loadPeople(tx, [hub.id], !toBuyers && d.toHubId ? [d.toHubId] : [])).filter((p) =>
    toBuyers ? p.row.hubId === hub.id : mayCarry(d.legKind, { ownHub: p.row.hubId === hub.id, kind: p.row.kind, headingThere: p.row.hubId !== hub.id }),
  );
  const lenders = toBuyers ? await lendersFor(tx, hub.id) : [];
  const ids = [...new Set([...team, ...lenders].map((p) => p.row.userId))];
  const told = await toldBy(tx, ids, d.id);
  const no = await refusedThese(tx, parcels.map((p) => p.id));
  // Said no without a reason we can meet: not asked about these parcels again.
  const willing = (id: string) => !no.has(id) || (told.has(id) && told.get(id)!.reason !== "other");
  const people: Person[] = [
    ...couriersOf(hub, team, pin, when).filter((c) => !c.second).map((courier) => ({ id: courier.id, courier })),
    ...(d.borrow ? lenders : []).map((l) => ({
      id: l.row.userId,
      courier: { id: l.row.userId, room: l.row.capacity, backKm: l.hubKm, backMin: l.hubKm / (25 / 60), loaded: [], second: false },
    })),
  ]
    .filter((p) => willing(p.id))
    .map((p) => ({ ...p, limit: told.get(p.id)?.limit }));

  const steps: Step[] = [];
  const spread = facts.spread && [...told.entries()].some(([id, t]) => no.has(id) && t.verdict === "spread");
  if (toBuyers && d.tries < MAX_TRIES && stops.length > 0 && stops.length <= MAX_STOPS) {
    const same = (a: Fit, b: Fit) => JSON.stringify(a.loads.map((l) => [l.driverId, l.stops.map((s) => s.id)])) === JSON.stringify(b.loads.map((l) => [l.driverId, l.stops.map((s) => s.id)]));
    const smaller: Step = { kind: "smaller", fit: fitLoads(hub, stops, people, "smaller", at), waitMin: null };
    const areas: Step = { kind: "areas", fit: fitLoads(hub, stops, people, "areas", at), waitMin: null };
    const order = spread ? [areas, smaller] : [smaller, areas];
    for (const s of order) {
      if (s.fit!.loads.length === 0 || (s.kind === "areas" && !facts.spread) || (steps[0]?.fit && same(steps[0].fit, s.fit!))) continue;
      steps.push(s);
    }
  }
  // Without any "no" they are only busy, and stuck loads have another way to be divided.
  if (!toBuyers && no.size > 0 && d.tries < MAX_TRIES) {
    const { trips } = fillVehicles(
      parcels.map((p) => p.orderId),
      withinLimits(team.filter((p) => willing(p.row.userId)), told, when, false).map((p) => ({
        id: p.row.userId, room: roomOf(p), truck: d.legKind === "transfer" && p.row.kind === "truck", loadingSameWay: false,
        busy: p.row.hubId !== hub.id || p.out.length > 0, km: p.at ? roadKm(p.at, hub) : null,
      })),
    );
    const of = new Map(parcels.map((p) => [p.orderId, stopOf(p, hub, when)]));
    const loads = trips.map((t) => ({ driverId: t.courierId, stops: t.ids.map((o) => of.get(o)!), km: 0, late: 0 }));
    if (loads.length > 0) steps.push({ kind: "smaller", fit: { loads, left: [], km: 0 }, waitMin: null });
  }
  const free = (id: string) => team.find((p) => p.row.userId === id);
  const from = [...told.entries()].flatMap(([id, t]) => (free(id) && t.limit.from && t.limit.from > at ? [Math.ceil((t.limit.from - at) / MIN)] : []));
  const waitMin = Math.min(...from);
  const due = Math.min(...(toBuyers ? stops : parcels.map((p) => stopOf(p, hub, when))).map((s) => (s.due === null ? Infinity : (s.due - at) / MIN)));
  const wait: Step[] = waitMin <= LATEST_MIN ? [{ kind: "wait", waitMin }] : [];
  if (waitMin <= SOON_MIN && due > waitMin + START_MIN) steps.push(...wait.splice(0));
  // One of their own who is nearly back is better than someone from elsewhere.
  const mayAskOut = joining || no.size > 0 || at - d.createdAt.getTime() >= PATIENCE_MS || !team.some((p) => p.row.kind === "shipper" && !told.get(p.row.userId)?.limit.out);
  const freeHere = team.some((p) => p.row.kind === "shipper" && !p.asked && !no.has(p.row.userId) && !told.has(p.row.userId) &&
    p.row.capacity - p.held >= parcels.length && driverState({ onDuty: true, held: p.held, loadBase: p.row.loadBase }) === "free");
  if (!d.borrow && lenders.length > 0 && mayAskOut && !freeHere) {
    // A few parcels picked off a big load only leave more loads behind: first ask who could take it whole.
    const crumbs = (s: Step) => s.fit !== undefined && s.fit.loads.reduce((n, l) => n + l.stops.length, 0) * 2 < parcels.length;
    steps.splice(0, steps.length, ...steps.filter((s) => !crumbs(s)), { kind: "borrow", waitMin: null });
  }
  steps.push(...wait);
  return { parcels, facts, told, no, lenders, steps, codes: new Map([...team, ...lenders].map((p) => [p.row.userId, p.row.code])) };
};

const jobOf = async (tx: Tx, d: DispatchRow): Promise<NextJob | null> => {
  const { parcels, facts, told, no, lenders, steps, codes } = await look(tx, d);
  const unread = await tx
    .select({ offerId: dispatchOffers.id, text: dispatchOffers.reasonText })
    .from(dispatchOffers)
    .where(and(eq(dispatchOffers.dispatchId, d.id), eq(dispatchOffers.reason, "other"), eq(dispatchOffers.reasonRead, false)));
  if (parcels.length === 0 || (steps.length === 0 && unread.length === 0)) return null;
  return {
    dispatchId: d.id,
    hubId: d.hubId,
    count: facts.count,
    km: Math.round(facts.km),
    spread: facts.spread,
    areas: facts.areas,
    refusals: [...no].filter((id) => codes.has(id)).map((id) => {
      const t = told.get(id);
      return { driverCode: codes.get(id)!, reason: t?.reason ?? null, value: t?.value ?? null, area: t?.area ?? null, verdict: t?.verdict ?? "unclear", usual: t?.usual ?? null };
    }),
    unread: unread.map((u) => ({ offerId: u.offerId, text: masked(u.text ?? "") })),
    options: steps.map((s) => ({
      kind: s.kind,
      loads: (s.fit?.loads ?? []).map((l) => ({ driverCode: codes.get(l.driverId) ?? null, count: l.stops.length, km: Math.round(l.km) })),
      left: s.fit ? parcels.length - s.fit.loads.reduce((n, l) => n + l.stops.length, 0) : 0,
      km: Math.round(s.fit?.km ?? 0),
      waitMin: s.waitMin,
      lenders: s.kind === "borrow" ? lenders.length : 0,
    })),
  };
};

/** Loads that are stuck, the biggest first, each with what could be done right now; `resting` wait for someone who said when. */
export const nextJobs = async (): Promise<{ jobs: NextJob[]; resting: string[] }> => {
  const db = getDb();
  const open = await db
    .select()
    .from(dispatches)
    .where(and(eq(dispatches.status, "waiting"), eq(dispatches.createdBy, AGENT), or(isNull(dispatches.nextAt), lte(dispatches.nextAt, now()))))
    .orderBy(asc(dispatches.createdAt), asc(dispatches.id))
    .limit(MAX_JOBS);
  const jobs: NextJob[] = [];
  for (const d of open) {
    await new Promise((r) => setImmediate(r)); // let other requests in between
    const job = await db.transaction((tx) => jobOf(tx, d));
    if (job) jobs.push(job);
  }
  const resting = await db
    .select({ id: dispatches.id })
    .from(dispatches)
    .where(and(eq(dispatches.status, "waiting"), eq(dispatches.createdBy, AGENT), gt(dispatches.nextAt, now())));
  jobs.sort((a, b) => b.count - a.count);
  return { jobs, resting: resting.map((r) => r.id) };
};

/**
 * Joins the hub's other loads that would be lent out too, as far as a lender has
 * room, so that one person is asked once. Returns the parcels added. Skips what
 * someone else is changing: we already hold a load and its parcels.
 */
const joinLent = async (tx: Tx, d: DispatchRow, lenders: Lender[], size: number): Promise<{ orderIds: string[]; tries: number }> => {
  const orderIds: string[] = [];
  let tries = d.tries;
  let room = Math.max(...lenders.map((l) => l.row.capacity)) - size;
  const waiting = room > 0
    ? await tx
        .select()
        .from(dispatches)
        .where(and(eq(dispatches.hubId, d.hubId), ne(dispatches.id, d.id), eq(dispatches.status, "waiting"), eq(dispatches.createdBy, AGENT), eq(dispatches.legKind, d.legKind), eq(dispatches.borrow, false)))
        .orderBy(asc(dispatches.createdAt), asc(dispatches.id))
        .limit(MAX_JOBS)
        .for("update", { skipLocked: true })
    : [];
  for (const o of waiting) {
    if (!mine(o, now())) continue;
    const { parcels, steps, no } = await look(tx, o, true);
    if (parcels.length === 0 || parcels.length > room || steps[0]?.kind !== "borrow" || lenders.some((l) => no.has(l.row.userId))) continue;
    const held = await tx.select({ id: shipments.id }).from(shipments).where(inArray(shipments.id, parcels.map((p) => p.id))).orderBy(asc(shipments.orderId)).for("update", { skipLocked: true });
    if (held.length !== parcels.length) continue;
    const closed = await tx.update(dispatchItems).set({ active: false }).where(and(eq(dispatchItems.dispatchId, o.id), eq(dispatchItems.active, true))).returning({ id: dispatchItems.shipmentId });
    // One taken back just before we held them is no longer ours to send.
    const still = new Set(closed.map((c) => c.id));
    await tx.update(dispatches).set({ status: "cancelled", closedAt: now() }).where(eq(dispatches.id, o.id));
    await pushChange(tx, "agent_note", o.id, await staffOf(tx, [o.hubId]), o.id);
    orderIds.push(...parcels.filter((p) => still.has(p.id)).map((p) => p.orderId));
    tries = Math.max(tries, o.tries);
    room -= parcels.length;
  }
  return { orderIds, tries };
};

/** Does one of the steps, worked out afresh: things may have changed since the assistant looked. */
export const agentNext = async (dispatchId: string, body: Record<string, unknown>): Promise<{ done: NextKind; dispatchIds: string[] }> => {
  if (!UUID.test(dispatchId)) throw new ScanError(404, "Không tìm thấy lượt giao việc");
  const why = shortText(body.detail, MAX_REASON) ?? null;
  return getDb().transaction(async (tx) => {
    const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, dispatchId)).for("update");
    if (!d) throw new ScanError(404, "Không tìm thấy lượt giao việc");
    await lockParcels(tx, d.id);
    const seen = mine(d, now()) ? await look(tx, d) : null;
    const step = seen?.steps.find((s) => s.kind === body.kind);
    if (!seen || !step) throw new ScanError(409, "Bước này không còn làm được"); // i18n-ignore: only the assistant reads it
    if (step.kind === "wait") {
      await tx.update(dispatches).set({ nextAt: new Date(now().getTime() + step.waitMin! * MIN) }).where(eq(dispatches.id, d.id));
      return { done: step.kind, dispatchIds: [d.id] };
    }
    if (step.kind === "borrow") {
      const more = await joinLent(tx, d, seen.lenders, seen.parcels.length);
      const orderIds = [...seen.parcels.map((p) => p.orderId), ...more.orderIds];
      let id = d.id;
      if (more.orderIds.length === 0) await borrowLocked(tx, d);
      else [id] = await replaceLoad(tx, { ...d, borrow: true, tries: more.tries }, [{ orderIds, rest: true }], why);
      await insertNote(tx, { hubId: d.hubId, dispatchId: id, driverId: null, kind: "borrowing", data: { count: orderIds.length }, detail: why });
      return { done: step.kind, dispatchIds: [id] };
    }
    const loads = step.fit!.loads.map((l) => ({ orderIds: l.stops.map((s) => s.id), preferred: l.driverId }));
    const sent = new Set(loads.flatMap((l) => l.orderIds));
    const rest = seen.parcels.map((p) => p.orderId).filter((o) => !sent.has(o));
    if (loads.length === 1 && rest.length === 0) {
      await retryLocked(tx, d, { driverId: loads[0].preferred, tries: d.tries + 1 });
      return { done: step.kind, dispatchIds: [d.id] };
    }
    return { done: step.kind, dispatchIds: await replaceLoad(tx, d, [...loads, ...(rest.length > 0 ? [{ orderIds: rest, rest: true }] : [])], why) };
  });
};

/** What the assistant made of a reason typed in words; `reason: null` when it could not tell. */
export const saveReading = async (offerId: string, body: Record<string, unknown>): Promise<{ saved: boolean }> => {
  if (!UUID.test(offerId)) throw new ScanError(404, "Không tìm thấy lời mời"); // i18n-ignore: only the assistant reads it
  const why = whyOf(body);
  if (why?.reason === "other") throw bad();
  return getDb().transaction(async (tx) => {
    const [ref] = await tx.select({ id: dispatchOffers.dispatchId }).from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (!ref) throw new ScanError(404, "Không tìm thấy lời mời"); // i18n-ignore: only the assistant reads it
    const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, ref.id)).for("update");
    const [offer] = await tx.select().from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (offer.reason !== "other" || offer.reasonRead) return { saved: false };
    // Makes no sense for a load to one shop or hub: as good as not understood.
    const fits = why && (d.legKind === "last_mile" || (why.reason !== "far" && why.reason !== "direction"));
    const cols = fits ? await reasonCols(tx, d, offer.driverId, why, offer.answeredAt!) : {};
    await tx.update(dispatchOffers).set({ ...cols, reasonRead: true }).where(eq(dispatchOffers.id, offerId));
    return { saved: true };
  });
};
