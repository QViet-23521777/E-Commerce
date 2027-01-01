// Hubs finding someone to carry parcels, and drivers answering. Kept apart from
// openapi.ts because every entry has the same shape.

type Props = Record<string, object>;
const text = (description: string) => ({ type: "string", description });

const op = (
  tag: string,
  summary: string,
  o: { body?: Props; required?: string[]; query?: string[]; ids?: string[] } = {},
) => ({
  tags: [tag],
  summary,
  security: [{ BearerAuth: [] }],
  parameters: [
    ...(o.ids ?? []).map((name) => ({ name, in: "path", required: true, schema: { type: "string" } })),
    ...(o.query ?? []).map((name) => ({ name, in: "query", schema: { type: "string" } })),
  ],
  ...(o.body
    ? {
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", properties: o.body, required: o.required ?? [] } } },
        },
      }
    : {}),
  responses: {
    "200": { description: "OK" },
    "400": { description: "Invalid data" },
    "401": { description: "Unauthorized" },
    "403": { description: "Token of another role" },
    "409": { description: "Not possible in the current state; the message says why" },
  },
});

const orderIds = { type: "array", items: { type: "string" } };
const point = { lat: { type: "number" }, lng: { type: "number" }, accuracy: { type: "number" } };
const id = { ids: ["id"] };

const chatPaths = (portal: "hub" | "shipper", tag: string) => ({
  [`/api/${portal}/chats`]: {
    get: op(tag, "My conversations, newest first"),
    post: op(tag, "Open a conversation with exactly one of these", {
      body: {
        driverCode: text("Code of a driver"),
        ...(portal === "shipper" ? { hubCode: text("Any hub"), orderId: text("An order I am delivering: writes to its buyer") } : {}),
      },
    }),
  },
  [`/api/${portal}/chats/{id}`]: { get: op(tag, "One conversation with its latest messages", id) },
  [`/api/${portal}/chats/{id}/messages`]: {
    post: op(tag, "Send a message", { ...id, body: { text: text("1 to 500 characters") }, required: ["text"] }),
  },
  [`/api/${portal}/chats/{id}/read`]: {
    post: op(tag, "Mark messages as read", { ...id, body: { upTo: text("Id of the last message seen") }, required: ["upTo"] }),
  },
});

export const dispatchPaths = {
  "/api/hub/scans": {
    post: op("Hub", "Scan many parcels at once; each succeeds or fails on its own", {
      body: { orderIds, type: text("As in /api/hub/scan"), transport: { type: "object" } },
      required: ["orderIds", "type"],
    }),
  },
  "/api/hub/drivers": { get: op("Hub", "My drivers with their state, and loads on the way here") },
  "/api/hub/drivers/{userId}/log": { get: op("Hub", "What happened between my hub and this driver", { ids: ["userId"] }) },
  "/api/hub/drivers/{userId}/ask": {
    post: op("Hub", "Ask one of my drivers who is off to start taking work", {
      ids: ["userId"],
      body: { dispatchId: text("The load they are needed for") },
    }),
  },
  "/api/hub/dispatches": {
    post: op("Hub", "Ask for someone to carry parcels that share the same next stop", {
      body: { orderIds, driverId: text("Asked first; left out, the nearest free driver is") },
      required: ["orderIds"],
    }),
  },
  "/api/hub/dispatches/{id}/cancel": { post: op("Hub", "Take back every parcel that has not left yet", id) },
  "/api/hub/dispatches/{id}/retry": { post: op("Hub", "Ask everyone again from the start", id) },
  "/api/hub/dispatches/{id}/handover": {
    post: op("Hub", "Hand the accepted load, or part of it, to its driver", { ...id, body: { orderIds } }),
  },
  "/api/hub/shipments/{orderId}/transport": {
    patch: op("Hub", "Note the airline or shipping line and its number", {
      ids: ["orderId"],
      body: { company: text("Up to 80 characters"), ref: text("Flight or vessel number, up to 80 characters") },
    }),
  },
  "/api/shipper/duty": { put: op("Shipper", "Start or stop receiving offers", { body: { on: { type: "boolean" } }, required: ["on"] }) },
  "/api/shipper/profile": {
    patch: op("Shipper", "Update my code, plate or vehicle", {
      body: { code: text("Unique, up to 20"), plate: text("Up to 20"), vehicleType: text("Up to 40") },
    }),
  },
  "/api/shipper/location": { post: op("Shipper", "My position while on duty", { body: point, required: ["lat", "lng"] }) },
  "/api/shipper/route": {
    post: op("Shipper", "Road from my position to a parcel I am delivering, or to my hub without orderId; null when unavailable", {
      body: { ...point, orderId: { type: "string" } },
      required: ["lat", "lng"],
    }),
  },
  "/api/shipper/trip": {
    post: op("Shipper", "Start or pause my delivery trip, or choose the next order", {
      body: { action: { type: "string", enum: ["start", "stop", "next"] }, orderId: text("For next"), ...point },
      required: ["action"],
    }),
  },
  "/api/shipper/offer": { get: op("Shipper", "The offer waiting for my answer, or null") },
  "/api/shipper/offers/{id}/accept": { post: op("Shipper", "Accept an offer", id) },
  "/api/shipper/offers/{id}/decline": { post: op("Shipper", "Decline an offer, with the reason if they tell", {
      ...id,
      body: {
        reason: { type: "string", enum: ["many", "far", "later", "direction", "off", "other"] },
        value: { type: "integer", description: "many: how many parcels they would take; later: 15, 30 or 60 minutes" },
        area: { type: "string", enum: ["N", "E", "S", "W"], description: "direction: where they would go" },
        text: text("other: their own words, at most 200 characters"),
      },
    }),
  },
  "/api/shipper/orders/{orderId}/picked-up": { post: op("Shipper", "I have the parcel from the shop", { ids: ["orderId"] }) },
  "/api/shipper/orders/{orderId}/arrived": { post: op("Shipper", "I brought the parcel to its next hub", { ids: ["orderId"] }) },
  "/api/shipper/parcels": {
    post: op("Shipper", "Report many parcels at once as collected or brought to their hub", {
      body: { orderIds, action: { type: "string", enum: ["picked_up", "arrived"] } },
      required: ["orderIds", "action"],
    }),
  },
  "/api/shipper/log": { get: op("Shipper", "My latest updates") },
  ...chatPaths("hub", "Hub"),
  ...chatPaths("shipper", "Shipper"),
  "/api/tracking/orders/{orderId}/way": {
    get: op("Tracking", "Road from the shipper to me while they are on the way to this order; null otherwise", { ids: ["orderId"] }),
  },
  "/api/tracking/orders/{orderId}/redelivery": {
    put: op("Tracking", "Choose when to receive my order after a failed delivery", {
      ids: ["orderId"],
      body: { from: text("Start of one of the times listed in redelivery.slots of the order") },
      required: ["from"],
    }),
  },
  "/api/tracking/orders/{orderId}/chat": {
    get: op("Tracking", "Messages with whoever is bringing my order", { ids: ["orderId"] }),
    post: op("Tracking", "Write to whoever is bringing my order", { ids: ["orderId"], body: { text: text("1 to 500 characters") }, required: ["text"] }),
  },
  "/api/tracking/orders/{orderId}/chat/read": {
    post: op("Tracking", "Mark messages as read", { ids: ["orderId"], body: { upTo: text("Id of the last message seen") }, required: ["upTo"] }),
  },
  "/api/shipper/areas": { get: op("Shipper", "Hubs I may ask to move to, given what I still carry") },
  "/api/shipper/requests": {
    get: op("Shipper", "My change requests"),
    post: op("Shipper", "Ask an admin to change my kind, capacity or hub", {
      body: { type: { type: "string", enum: ["kind", "capacity", "hub"] }, value: {}, reason: text("At least 20 characters") },
      required: ["type", "value", "reason"],
    }),
  },
  "/api/shipper/requests/{id}/withdraw": { post: op("Shipper", "Withdraw a pending request", id) },
  "/api/tracking/admin/drivers": { get: op("Tracking", "Every driver with their current state") },
  "/api/tracking/admin/legs": { get: op("Tracking", "Legs under way or waiting: from, to and who carries them") },
  "/api/tracking/admin/log": { get: op("Tracking", "Latest dispatch activity of every hub") },
  "/api/tracking/admin/staffing": { get: op("Tracking", "Hubs without a shipper, or short of drivers for the next day") },
  "/api/tracking/admin/requests": { get: op("Tracking", "Drivers' change requests", { query: ["status"] }) },
  "/api/tracking/admin/requests/{id}/approve": { post: op("Tracking", "Approve a change request", id) },
  "/api/tracking/admin/requests/{id}/reject": {
    post: op("Tracking", "Reject a change request", { ...id, body: { note: text("Why") }, required: ["note"] }),
  },
};
