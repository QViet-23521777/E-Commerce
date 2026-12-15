// Fake inventory-service (and activity-service) over `fetch`, shaped like the
// real phase-7 inventory responses, so payment tests run without either service.
import { mock } from "node:test";

export type FakeInventory = {
  price: number;
  // Sale percentage (inventory returns productId.sale), 0 when absent.
  sale?: number;
  name: string;
  sellerId?: string;
  quantity: number;
  imageUrl?: string;
  catalogId?: string;
  // Catalog product deleted: inventory answers productId: null.
  deletedProduct?: boolean;
};

export type MockInventoryOptions = {
  inventories: Record<string, FakeInventory>;
  failBuy?: boolean;
  failRestore?: boolean;
  // Hold `buy/batch` (or `restore/batch`) replies until this many calls have
  // arrived, then answer them one after another — forces a real race.
  barrier?: { buy?: number; restore?: number };
  // Delay every restore/batch reply by this many ms (a slow inventory).
  restoreDelayMs?: number;
};

type Item = { inventoryId: string; quantity: number };

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const mockInventory = (opts: MockInventoryOptions) => {
  const stock: Record<string, number> = {};
  for (const [id, inv] of Object.entries(opts.inventories)) stock[id] = inv.quantity;
  const calls = { buy: 0, restore: 0, activity: 0 };
  // Bodies of POST /api/activities, in arrival order.
  const activities: unknown[] = [];
  const inits: { buy: RequestInit[]; restore: RequestInit[] } = { buy: [], restore: [] };

  // Barrier: queue of release callbacks per kind, plus a serial chain.
  const waiting: Record<"buy" | "restore", (() => void)[]> = { buy: [], restore: [] };
  let chain: Promise<unknown> = Promise.resolve();
  const gate = async (kind: "buy" | "restore") => {
    const n = opts.barrier?.[kind];
    if (!n) return;
    await new Promise<void>((resolve) => {
      waiting[kind].push(resolve);
      if (waiting[kind].length >= n) waiting[kind].splice(0).forEach((r) => r());
    });
  };
  const serial = <T>(fn: () => T): Promise<T> => {
    const next = chain.then(fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const buy = (items: Item[]) => {
    if (opts.failBuy) return reply(500, { success: false, message: "Internal server error" });
    for (const it of items) {
      const inv = opts.inventories[it.inventoryId];
      if (!inv) return reply(400, { success: false, message: `Inventory not found for ${it.inventoryId}` });
      if ((stock[it.inventoryId] ?? 0) < it.quantity)
        return reply(400, { success: false, message: `Insufficient inventory for ${inv.name}` });
    }
    for (const it of items) stock[it.inventoryId] -= it.quantity;
    return reply(200, { success: true, data: items });
  };

  const restore = (items: Item[]) => {
    if (opts.failRestore) return reply(500, { success: false, message: "Internal server error" });
    for (const it of items) stock[it.inventoryId] = (stock[it.inventoryId] ?? 0) + it.quantity;
    return reply(200, { success: true, data: items });
  };

  const fake = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const path = url.pathname;

    if (path === "/api/activities" && method === "POST") {
      calls.activity++;
      activities.push(body);
      return reply(200, { success: true });
    }
    if (path === "/api/inventory/buy/batch" && method === "POST") {
      calls.buy++;
      inits.buy.push(init);
      await gate("buy");
      return serial(() => buy(body.items));
    }
    if (path === "/api/inventory/restore/batch" && method === "POST") {
      calls.restore++;
      inits.restore.push(init);
      await gate("restore");
      if (opts.restoreDelayMs) await new Promise((r) => setTimeout(r, opts.restoreDelayMs));
      return serial(() => restore(body.items));
    }
    const m = path.match(/^\/api\/inventory\/([^/]+)$/);
    if (m && method === "GET") {
      const id = decodeURIComponent(m[1]);
      const inv = opts.inventories[id];
      if (!inv) return reply(404, { success: false, message: "Inventory not found" });
      return reply(200, {
        success: true,
        data: {
          _id: id,
          name: inv.name,
          quantity: stock[id],
          sellerId: inv.sellerId ?? null,
          productId: inv.deletedProduct
            ? null
            : {
                _id: inv.catalogId ?? `cat-${id}`,
                price: inv.price,
                sale: inv.sale ?? 0,
                name: inv.name,
                imageUrl: inv.imageUrl ?? null,
              },
        },
      });
    }
    return reply(404, { success: false, message: `unmocked ${method} ${path}` });
  };

  const handle = mock.method(globalThis, "fetch", fake as typeof fetch);
  return { calls, stock, inits, activities, restore: () => handle.mock.restore() };
};
