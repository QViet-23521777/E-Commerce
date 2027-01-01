import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Area, LoadFacts, Reason, Verdict } from "../dispatch/refusals";

export const HUB_TYPES = ["pickup", "sorting", "delivery", "customs"] as const;
export const REGIONS = ["north", "central", "south", "intl"] as const;
export const LINK_MODES = ["road", "air", "sea"] as const;
export const LEG_MODES = ["road", "air", "sea", "last_mile"] as const;
export const LEG_STATUSES = ["pending", "in_transit", "done"] as const;
export const SHIPMENT_STATUSES = [
  "created",
  "picked_up",
  "in_transit",
  "in_customs",
  "at_hub",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;
export const SCAN_TYPES = [
  "picked_up",
  "arrived_hub",
  "departed_hub",
  "customs_cleared",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
] as const;
export const DRIVER_KINDS = ["shipper", "truck"] as const;
export const LEG_KINDS = ["pickup", "transfer", "last_mile"] as const;
export const DISPATCH_STATUSES = ["offering", "waiting", "accepted", "cancelled"] as const;
export const OFFER_STATUSES = ["open", "accepted", "declined", "expired", "cancelled"] as const;
export const REQUEST_TYPES = ["kind", "capacity", "hub"] as const;
export const REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn"] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export type LegMode = (typeof LEG_MODES)[number];
export type LegStatus = (typeof LEG_STATUSES)[number];
export type ScanType = (typeof SCAN_TYPES)[number];

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const REFUSAL_REASONS: readonly Reason[] = ["many", "far", "later", "direction", "off", "other"];

const inList = (col: string, values: readonly string[]) =>
  sql.raw(`${col} IN (${values.map((v) => `'${v}'`).join(", ")})`);

export const hubs = pgTable(
  "hubs",
  {
    id: id(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    region: text("region").notNull(),
    country: text("country").notNull().default("VN"),
    province: text("province").notNull(),
    provinceKeys: text("province_keys").array().notNull().default(sql`'{}'`),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    handlingMin: integer("handling_min").notNull(),
  },
  (t) => [
    check("hubs_type_valid", inList("type", HUB_TYPES)),
    check("hubs_region_valid", inList("region", REGIONS)),
  ],
);

export const hubLinks = pgTable(
  "hub_links",
  {
    id: id(),
    fromHubId: uuid("from_hub_id")
      .notNull()
      .references(() => hubs.id),
    toHubId: uuid("to_hub_id")
      .notNull()
      .references(() => hubs.id),
    mode: text("mode").notNull(),
    durationMin: integer("duration_min").notNull(),
    distanceKm: integer("distance_km").notNull(),
    polyline: text("polyline"),
  },
  (t) => [
    unique("hub_links_from_to_unique").on(t.fromHubId, t.toHubId),
    check("hub_links_mode_valid", inList("mode", LINK_MODES)),
  ],
);

// Everything except the keys, status and counters is nullable: a shipment row
// can be a "cancelled" placeholder written before any route exists.
export const shipments = pgTable(
  "shipments",
  {
    id: id(),
    orderId: text("order_id").notNull().unique(),
    buyerId: text("buyer_id").notNull().default(""),
    sellerIds: text("seller_ids").array().notNull().default(sql`'{}'`),
    originLat: doublePrecision("origin_lat"),
    originLng: doublePrecision("origin_lng"),
    destLat: doublePrecision("dest_lat"),
    destLng: doublePrecision("dest_lng"),
    destAddress: text("dest_address"),
    recipientName: text("recipient_name"),
    status: text("status").notNull(),
    currentLegSeq: integer("current_leg_seq").notNull().default(1),
    shipperId: text("shipper_id"),
    eta: timestamp("eta", { withTimezone: true }),
    // Told to the buyer once and never moved, unlike eta; late means after it.
    promisedAt: timestamp("promised_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    simSpeed: integer("sim_speed"),
    // When it goes out again after a failed delivery, and who chose that.
    redeliverFrom: timestamp("redeliver_from", { withTimezone: true }),
    redeliverTo: timestamp("redeliver_to", { withTimezone: true }),
    redeliverBy: text("redeliver_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("shipments_status_valid", inList("status", SHIPMENT_STATUSES)),
    check("shipments_redeliver_by_valid", sql`${t.redeliverBy} IN ('buyer', 'system')`),
  ],
);

export const shipmentLegs = pgTable(
  "shipment_legs",
  {
    id: id(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    fromHubId: uuid("from_hub_id").references(() => hubs.id), // null = shop
    toHubId: uuid("to_hub_id").references(() => hubs.id), // null = customer
    mode: text("mode").notNull(),
    status: text("status").notNull().default("pending"),
    plannedMin: integer("planned_min").notNull(),
    departedAt: timestamp("departed_at", { withTimezone: true }),
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    polyline: text("polyline"),
    // Who accepted to carry this leg, and when their part of it ended (they
    // reported arriving, or the hub scanned it). Hub staff may scan later.
    carrierId: text("carrier_id"),
    carrierDoneAt: timestamp("carrier_done_at", { withTimezone: true }),
    // Air and sea legs: airline or shipping line, and the flight or vessel number.
    transportCompany: text("transport_company"),
    transportRef: text("transport_ref"),
  },
  (t) => [
    index("shipment_legs_carrier_idx").on(t.carrierId).where(sql`carrier_done_at IS NULL`),
    unique("shipment_legs_shipment_seq_unique").on(t.shipmentId, t.seq),
    check("shipment_legs_mode_valid", inList("mode", LEG_MODES)),
    check("shipment_legs_status_valid", inList("status", LEG_STATUSES)),
  ],
);

// Append-only scan log.
export const trackingEvents = pgTable(
  "tracking_events",
  {
    id: id(),
    eventId: uuid("event_id").notNull().unique(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    legSeq: integer("leg_seq").notNull(),
    type: text("type").notNull(),
    hubId: uuid("hub_id").references(() => hubs.id),
    actorId: text("actor_id"),
    actorRole: text("actor_role"),
    note: text("note"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("tracking_events_shipment_idx").on(t.shipmentId, t.occurredAt),
    check("tracking_events_type_valid", inList("type", SCAN_TYPES)),
  ],
);

export const hubStaff = pgTable("hub_staff", {
  userId: text("user_id").primaryKey(),
  hubId: uuid("hub_id")
    .notNull()
    .references(() => hubs.id),
});

// A driver: a shipper on a bike or a truck. Every column after hub_id is
// nullable or has a default, so an older image can still insert rows.
export const shippers = pgTable(
  "shippers",
  {
    userId: text("user_id").primaryKey(),
    hubId: uuid("hub_id")
      .notNull()
      .references(() => hubs.id),
    kind: text("kind").$type<"shipper" | "truck">().notNull().default("shipper"),
    code: text("code").unique(),
    plate: text("plate"),
    vehicleType: text("vehicle_type"),
    capacity: integer("capacity").notNull().default(30),
    // Parcels held right after the last accepted dispatch; "free" is measured against it.
    loadBase: integer("load_base").notNull().default(0),
    onDuty: boolean("on_duty").notNull().default(false),
    // Sample account with nobody behind it: accepts offers by itself.
    autoAccept: boolean("auto_accept").notNull().default(false),
    lastOfferedAt: timestamp("last_offered_at", { withTimezone: true }),
    // The stop the driver is heading for; null when no trip runs. Only ever trusted
    // together with the shipment's own state (isCurrentStop), so it may go stale.
    currentShipmentId: uuid("current_shipment_id"),
  },
  () => [check("shippers_kind_valid", inList("kind", DRIVER_KINDS))],
);

// Where a driver finished their last stop, until they have left it: the next buyer
// sees nothing before that. A buyer's address, so apart from `shippers`, which the
// assistant's read-only account may read.
export const lastStops = pgTable("last_stops", {
  userId: text("user_id")
    .primaryKey()
    .references(() => shippers.userId, { onDelete: "cascade" }),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
});

// One hub asking for someone to carry parcels that share the same next leg.
export const dispatches = pgTable(
  "dispatches",
  {
    id: id(),
    hubId: uuid("hub_id")
      .notNull()
      .references(() => hubs.id),
    toHubId: uuid("to_hub_id").references(() => hubs.id), // null = customer
    legKind: text("leg_kind").$type<(typeof LEG_KINDS)[number]>().notNull(),
    status: text("status").$type<(typeof DISPATCH_STATUSES)[number]>().notNull(),
    // "Ask again from the start" opens a new round; earlier answers stop counting.
    round: integer("round").notNull().default(1),
    firstDriverId: text("first_driver_id"),
    driverId: text("driver_id"),
    createdBy: text("created_by").notNull(),
    // Free shippers of nearby hubs may be asked too; only they have to agree.
    borrow: boolean("borrow").notNull().default(false),
    // How often these parcels were already divided or offered again by the assistant.
    tries: integer("tries").notNull().default(0),
    // The assistant leaves the load alone until then: someone said they come later.
    nextAt: timestamp("next_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [
    index("dispatches_open_idx").on(t.createdAt).where(sql`status IN ('offering', 'waiting')`),
    index("dispatches_hub_idx").on(t.hubId, t.createdAt),
    check("dispatches_leg_kind_valid", inList("leg_kind", LEG_KINDS)),
    check("dispatches_status_valid", inList("status", DISPATCH_STATUSES)),
  ],
);

export const dispatchItems = pgTable(
  "dispatch_items",
  {
    id: id(),
    dispatchId: uuid("dispatch_id")
      .notNull()
      .references(() => dispatches.id, { onDelete: "cascade" }),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    legSeq: integer("leg_seq").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    index("dispatch_items_dispatch_idx").on(t.dispatchId),
    uniqueIndex("dispatch_items_active_shipment").on(t.shipmentId).where(sql`active`),
  ],
);

export const dispatchOffers = pgTable(
  "dispatch_offers",
  {
    id: id(),
    dispatchId: uuid("dispatch_id")
      .notNull()
      .references(() => dispatches.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    driverId: text("driver_id").notNull(),
    // Busy people and other hubs' drivers; they get less time and are limited per round.
    wasBusy: boolean("was_busy").notNull(),
    status: text("status").$type<(typeof OFFER_STATUSES)[number]>().notNull().default("open"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    // Why they said no, when they told. `reasonText` is the driver's own words: never logged, never shown to a hub.
    reason: text("reason").$type<Reason>(),
    reasonValue: integer("reason_value"),
    reasonArea: text("reason_area").$type<Area>(),
    reasonText: text("reason_text"),
    reasonRead: boolean("reason_read").notNull().default(false),
    /** The load as it was then, in numbers, and whether they bear the reason out. */
    reasonFacts: jsonb("reason_facts").$type<LoadFacts & { verdict: Verdict; usual: number | null }>(),
  },
  (t) => [
    index("dispatch_offers_dispatch_idx").on(t.dispatchId),
    uniqueIndex("dispatch_offers_open_dispatch").on(t.dispatchId).where(sql`status = 'open'`),
    uniqueIndex("dispatch_offers_open_driver").on(t.driverId).where(sql`status = 'open'`),
    check("dispatch_offers_status_valid", inList("status", OFFER_STATUSES)),
    check("dispatch_offers_reason_valid", inList("reason", REFUSAL_REASONS)),
  ],
);

// What happened, for the hub-driver channel and the admin feed. dispatch_id and
// driver_id are plain values: a foreign key would lock rows out of order.
export const dispatchLog = pgTable(
  "dispatch_log",
  {
    id: id(),
    hubId: uuid("hub_id")
      .notNull()
      .references(() => hubs.id),
    driverId: text("driver_id"),
    dispatchId: uuid("dispatch_id"),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("dispatch_log_created_idx").on(t.createdAt),
    index("dispatch_log_driver_idx").on(t.driverId, t.createdAt),
  ],
);

export const AGENT_NOTE_KINDS = ["retried", "asked_driver", "asked_on_duty", "needs_more", "advice", "auto_sent", "grouped", "late", "forecast", "borrowing", "lent", "hurry"] as const;

// What the dispatch assistant did or found. No driver_id: for the hub's staff;
// with one: for that driver alone ("asked_on_duty" and "hurry").
export const agentNotes = pgTable(
  "agent_notes",
  {
    id: id(),
    hubId: uuid("hub_id")
      .notNull()
      .references(() => hubs.id),
    dispatchId: uuid("dispatch_id"),
    driverId: text("driver_id"),
    kind: text("kind").$type<(typeof AGENT_NOTE_KINDS)[number]>().notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    // The assistant's own words, Vietnamese only; never shown to a driver.
    detail: text("detail"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("agent_notes_hub_idx").on(t.hubId, t.createdAt),
    index("agent_notes_driver_idx").on(t.driverId, t.createdAt),
    check("agent_notes_kind_valid", inList("kind", AGENT_NOTE_KINDS)),
  ],
);

// Messages between a driver and exactly one other end: a hub, another driver,
// or the buyer of a parcel. For two drivers, driver_id is the smaller id.
export const chatThreads = pgTable(
  "chat_threads",
  {
    id: id(),
    driverId: text("driver_id").notNull(),
    hubId: uuid("hub_id").references(() => hubs.id),
    peerDriverId: text("peer_driver_id"),
    shipmentId: uuid("shipment_id").references(() => shipments.id, { onDelete: "cascade" }),
    // The last message each end has seen; a hub's staff share one mark.
    driverReadId: uuid("driver_read_id"),
    otherReadId: uuid("other_read_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("chat_threads_driver_hub_unique").on(t.driverId, t.hubId),
    unique("chat_threads_driver_peer_unique").on(t.driverId, t.peerDriverId),
    unique("chat_threads_driver_shipment_unique").on(t.driverId, t.shipmentId),
    index("chat_threads_hub_idx").on(t.hubId),
    index("chat_threads_peer_idx").on(t.peerDriverId),
    index("chat_threads_shipment_idx").on(t.shipmentId),
    check("chat_threads_one_end", sql`num_nonnulls(hub_id, peer_driver_id, shipment_id) = 1`),
  ],
);

// Ids are uuidv7, so they also give the order and serve as read marks.
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => chatThreads.id, { onDelete: "cascade" }),
    senderId: text("sender_id").notNull(),
    fromDriver: boolean("from_driver").notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("chat_messages_thread_idx").on(t.threadId, t.id),
    index("chat_messages_sender_idx").on(t.senderId, t.createdAt),
    check("chat_messages_length", sql`char_length(text) BETWEEN 1 AND 1000`),
  ],
);

// Changes a driver may only ask for; an admin decides.
export const changeRequests = pgTable(
  "change_requests",
  {
    id: id(),
    driverId: text("driver_id").notNull(),
    type: text("type").$type<(typeof REQUEST_TYPES)[number]>().notNull(),
    fromValue: text("from_value").notNull(),
    toValue: text("to_value").notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<(typeof REQUEST_STATUSES)[number]>().notNull().default("pending"),
    decidedBy: text("decided_by"),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("change_requests_pending_driver").on(t.driverId).where(sql`status = 'pending'`),
    index("change_requests_driver_idx").on(t.driverId, t.createdAt),
    check("change_requests_type_valid", inList("type", REQUEST_TYPES)),
    check("change_requests_status_valid", inList("status", REQUEST_STATUSES)),
  ],
);

export const shipperLocations = pgTable(
  "shipper_locations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    shipmentId: uuid("shipment_id").references(() => shipments.id, { onDelete: "cascade" }),
    shipperId: text("shipper_id").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    accuracyM: doublePrecision("accuracy_m"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("shipper_locations_recorded_at_idx").on(t.recordedAt)],
);

export const outbox = pgTable(
  "outbox",
  {
    id: id(),
    topic: text("topic").notNull(),
    key: text("key").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [index("outbox_unpublished_idx").on(t.createdAt).where(sql`published_at IS NULL`)],
);
