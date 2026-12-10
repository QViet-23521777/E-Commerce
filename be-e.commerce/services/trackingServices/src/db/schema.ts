import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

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

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];
export type LegMode = (typeof LEG_MODES)[number];
export type LegStatus = (typeof LEG_STATUSES)[number];
export type ScanType = (typeof SCAN_TYPES)[number];

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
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
    attempts: integer("attempts").notNull().default(0),
    simSpeed: integer("sim_speed"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [check("shipments_status_valid", inList("status", SHIPMENT_STATUSES))],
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
  },
  (t) => [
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

export const shippers = pgTable("shippers", {
  userId: text("user_id").primaryKey(),
  hubId: uuid("hub_id")
    .notNull()
    .references(() => hubs.id),
});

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
