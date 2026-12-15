// Isolated stack for checking the recommendation feature end to end:
//   real frontend lib (fe-e.commerce/lib) -> real gateway -> real activity and
//   inventory services -> throwaway Postgres + Redis containers.
// The only thing taken from the running project is a read-only dump of the
// catalogue (products + inventories). Kafka is stubbed: its consumer only logs.
import { execFileSync, spawn } from "node:child_process";
import { createRequire, registerHooks } from "node:module";
import { existsSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BE = path.resolve(HERE, "../..");
const FE = path.resolve(BE, "../fe-e.commerce");
const SOURCE_PG = process.env.RECO_SOURCE_PG ?? "ecommerce-postgres";
const PG = "reco-eval-pg";
const REDIS = "reco-eval-redis";
const PORT = { pg: 5544, redis: 6390, gateway: 3900, inventory: 3903, activity: 3904 };
const JWT_SECRET = "reco-eval-secret";

export const GATEWAY = `http://localhost:${PORT.gateway}`;
export const ACTIVITY = `http://localhost:${PORT.activity}`;
export const INVENTORY = `http://localhost:${PORT.inventory}`;

const docker = (args, input) =>
  execFileSync("docker", args, { input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (what, probe) => {
  for (let i = 0; i < 120; i++) {
    if (await probe()) return;
    await sleep(500);
  }
  throw new Error(`${what} did not become ready`);
};

/** Run SQL on the throwaway Postgres; rows come back as arrays of strings. */
export const sql = (db, query) =>
  docker(["exec", "-i", PG, "psql", "-U", "ecommerce", "-d", db, "-v", "ON_ERROR_STOP=1", "-AtF", "\t"], query)
    .split("\n").filter(Boolean).map((l) => l.trimEnd().split("\t"));
export const redis = (...args) => docker(["exec", REDIS, "redis-cli", ...args]).trim();

const children = [];
const runService = (dir, env, preload = []) => {
  const log = openSync(path.join(tmpdir(), `reco-eval-${path.basename(dir)}.log`), "w");
  children.push(
    spawn(process.execPath, ["-r", "ts-node/register/transpile-only", ...preload, "src/index.ts"], {
      cwd: path.join(BE, dir),
      stdio: ["ignore", log, log],
      env: { ...process.env, NODE_ENV: "test", INTERNAL_SECRET: "reco-eval", KAFKA_BROKER: "127.0.0.1:1", ...env },
    }),
  );
};

export const stopStack = () => {
  for (const c of children.splice(0)) c.kill();
  for (const name of [PG, REDIS]) {
    try { docker(["rm", "-f", name]); } catch { /* not running */ }
  }
};

export const startStack = async () => {
  stopStack();
  process.once("SIGINT", () => { stopStack(); process.exit(130); });
  docker(["run", "-d", "--rm", "--name", PG, "-e", "POSTGRES_USER=ecommerce", "-e", "POSTGRES_PASSWORD=ecommerce",
    "-p", `127.0.0.1:${PORT.pg}:5432`, "postgres:18"]);
  docker(["run", "-d", "--rm", "--name", REDIS, "-p", `127.0.0.1:${PORT.redis}:6379`, "redis:7-alpine"]);
  await waitFor("postgres", () => {
    // -h: the image's first-boot server listens on the unix socket only.
    try { docker(["exec", PG, "psql", "-h", "127.0.0.1", "-U", "ecommerce", "-c", "select 1"]); return true; } catch { return false; }
  });
  sql("ecommerce", "create database inventory;\ncreate database activity;");
  // Whole schema (so migrations see themselves as applied), then the data.
  docker(["exec", "-i", PG, "psql", "-U", "ecommerce", "-d", "inventory", "-q", "-v", "ON_ERROR_STOP=1"],
    docker(["exec", SOURCE_PG, "pg_dump", "-U", "ecommerce", "--no-owner", "ecommerce_inventory"]));

  const pgUrl = (db) => `postgres://ecommerce:ecommerce@localhost:${PORT.pg}/${db}`;
  const REDIS_URL = `redis://localhost:${PORT.redis}`;
  const urls = { ACTIVITY_SERVICE_URL: ACTIVITY, PRODUCT_SERVICE_URL: INVENTORY, INVENTORY_SERVICE_URL: INVENTORY };
  runService("services/inventoryServices", { PORT: String(PORT.inventory), DATABASE_URL: pgUrl("inventory"), REDIS_URL });
  runService("services/activityServices", { PORT: String(PORT.activity), DATABASE_URL: pgUrl("activity"), REDIS_URL, ...urls },
    ["-r", path.join(HERE, "stub-kafka.cjs")]);
  runService("gateway", {
    PORT: String(PORT.gateway), JWT_SECRET, ...urls, REALTIME_SERVICE_URL: "",
    // Lets each simulated buyer keep an own address in the rate limiter.
    TRUSTED_PROXY_IPS: "127.0.0.1,::1",
  });
  const up = (url) => async () => fetch(url).then((r) => r.ok, () => false);
  await Promise.all([
    waitFor("gateway", up(`${GATEWAY}/health`)),
    waitFor("activity", up(`${ACTIVITY}/openapi.json`)),
    waitFor("inventory", up(`${INVENTORY}/openapi.json`)),
  ]);
};

// ─── Frontend: the real lib/*.ts, with a minimal browser around it ──────────
registerHooks({
  resolve(spec, ctx, next) {
    const base = spec.startsWith("@/") ? pathToFileURL(path.join(FE, spec.slice(2))).href
      : spec.startsWith(".") && ctx.parentURL ? new URL(spec, ctx.parentURL).href : null;
    if (base?.startsWith("file:") && !path.extname(base) && existsSync(fileURLToPath(`${base}.ts`))) return next(`${base}.ts`, ctx);
    return next(spec, ctx);
  },
});

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
};
globalThis.window = { location: { pathname: "/", href: "" }, dispatchEvent() {}, addEventListener() {}, removeEventListener() {} };
process.env.NEXT_PUBLIC_API_URL = GATEWAY;

/** Every gateway call made by the frontend lib: [method, path, status]. */
export const calls = [];
// Off = every call gets a fresh address, so the simulation is not throttled.
export const limiter = { realistic: false, ip: "10.0.0.1" };
let n = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  if (!String(url).startsWith(GATEWAY)) return realFetch(url, init);
  const ip = limiter.realistic ? limiter.ip : `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const res = await realFetch(url, { ...init, headers: { ...init.headers, "cf-connecting-ip": ip } });
  calls.push([init.method ?? "GET", String(url).slice(GATEWAY.length), res.status]);
  return res;
};

const jwt = createRequire(path.join(BE, "gateway/package.json"))("jsonwebtoken");
export const tokenFor = (userId) => jwt.sign({ userId, email: `${userId}@example.test`, role: "user" }, JWT_SECRET);
/** Sign the simulated browser in as `userId` (null = guest). */
export const signIn = (userId) => (userId ? store.set("access_token_user", tokenFor(userId)) : store.clear());

export const fe = {
  ...(await import(pathToFileURL(path.join(FE, "lib/activity.ts")).href)),
  ...(await import(pathToFileURL(path.join(FE, "lib/recommendations.ts")).href)),
};

/** What payment-service sends after a paid order, then what checkout does.
 *  Takes catalogue product ids; payment sends the LISTING id (inventories.id),
 *  because that is what its order items call `productId`. */
export const purchase = async (userId, ...productIds) => {
  const listing = new Map(sql("inventory", `select distinct on (product_id) product_id, id from inventories
    where product_id in (${productIds.map((p) => `'${p}'`).join(",")}) order by product_id, id;`));
  for (const productId of productIds.map((p) => listing.get(p))) {
    const r = await realFetch(`${ACTIVITY}/api/activities`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, activity: "buy", productId }),
    });
    if (!r.ok) throw new Error(`buy not recorded: ${r.status}`);
  }
  await fe.flushActivities(userId);
};
export const view = (productId) => fe.trackActivity("view", { productId });

/** Sellable products, each with the DummyJSON sub-category it was seeded from.
 *  The services never see that label: it is the independent ground truth. */
export const loadCatalog = () => {
  const raw = JSON.parse(readFileSync(path.join(BE, "datasets/dummyjson-products.json"), "utf8"));
  const label = new Map((raw.products ?? raw).map((p) => [p.title.toLowerCase().trim(), p.category]));
  return sql("inventory", `select id, type, price, num_purchases, translate(name, E'\\t\\n', '  '), translate(description, E'\\t\\n', '  ')
    from products p where status = 'approved' and exists (select 1 from inventories i where i.product_id = p.id) order by id;`)
    .map(([id, type, price, sold, name, description]) => ({
      id, type, price: Number(price), sold: Number(sold), name, description, sub: label.get(name.toLowerCase().trim()),
    }));
};
