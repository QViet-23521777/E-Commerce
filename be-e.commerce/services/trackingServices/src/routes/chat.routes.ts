import { Context, Hono } from "hono";
import {
  chatGoods,
  chatHubs,
  driverViewer,
  hubViewer,
  listThreads,
  markOrderRead,
  markRead,
  openThread,
  orderChat,
  readThread,
  sendMessage,
  sendOrderMessage,
} from "../dispatch/chat";
import { ScanError } from "../services/shipments";
import { answer, bodyOf, userId } from "./http";

// Messages between hubs, drivers and the buyers they deliver to. Mounted
// inside trackingRoutes, which already requires a signed-in user.
const routes = new Hono();

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const idOf = (v: unknown): string => {
  if (typeof v !== "string" || !UUID.test(v)) throw new ScanError(404, "Không tìm thấy hội thoại");
  return v.toLowerCase();
};
const optional = (v: unknown): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !v || v.length > 128 || v.includes("\0")) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
  return v;
};

for (const [portal, viewerOf] of [["hub", hubViewer], ["shipper", driverViewer]] as const) {
  const viewer = (c: Context) => viewerOf(userId(c));
  routes.get(`/${portal}/chats`, answer(async (c) => {
    const v = await viewer(c);
    const threads = await listThreads(v);
    if (portal === "hub") return { threads };
    const [hubs, goods] = await Promise.all([chatHubs(), chatGoods(v, threads)]);
    return { threads, hubs, goods };
  }));
  routes.post(`/${portal}/chats`, answer(async (c) => {
    const v = await viewer(c);
    const { hubCode, driverCode, orderId } = await bodyOf(c);
    return openThread(v, { hubCode: optional(hubCode), driverCode: optional(driverCode), orderId: optional(orderId) });
  }));
  routes.get(`/${portal}/chats/:id`, answer(async (c) => readThread(await viewer(c), idOf(c.req.param("id")))));
  routes.post(`/${portal}/chats/:id/messages`, answer(async (c) => {
    const v = await viewer(c);
    return sendMessage(v, idOf(c.req.param("id")), (await bodyOf(c)).text);
  }, 201));
  routes.post(`/${portal}/chats/:id/read`, answer(async (c) => {
    const v = await viewer(c);
    return markRead(v, idOf(c.req.param("id")), idOf((await bodyOf(c)).upTo));
  }));
}

routes.get("/orders/:orderId/chat", answer((c) => orderChat(userId(c), c.req.param("orderId")!)));
routes.post("/orders/:orderId/chat", answer(async (c) => sendOrderMessage(userId(c), c.req.param("orderId")!, (await bodyOf(c)).text), 201));
routes.post("/orders/:orderId/chat/read", answer(async (c) => markOrderRead(userId(c), c.req.param("orderId")!, idOf((await bodyOf(c)).upTo))));

export default routes;
