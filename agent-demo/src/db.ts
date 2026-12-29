// ĐỌC DỮ LIỆU THẬT từ database tracking (hoặc tracking_test), bằng tài khoản CHỈ ĐỌC.
//
// Cách làm: chụp một "ảnh" dữ liệu lúc bắt đầu chạy, đổ vào các mảng trong data.ts
// (thay cho dữ liệu giả). Nhờ vậy tools.ts, checks.ts và agent không phải sửa gì.
//
// Cách tính giống hệt hệ thống thật (trackingServices/src/dispatch/drivers.ts):
//   - Kiện đang giữ = chặng đã có người nhận (carrier_id), người chở chưa báo xong,
//     chặng chưa done, và kiện chưa giao xong hay huỷ.
//   - Đang chở tới = kho đích của những chặng đường bộ đang giữ.

import { Redis } from "ioredis";
import pg from "pg";
import { NOW, dispatches, drivers, hubs, offers, type Dispatch, type Driver, type Offer } from "./data.js";

const HELD = `
  l.carrier_id = s.user_id AND l.carrier_done_at IS NULL AND l.status <> 'done'
  AND sh.status NOT IN ('delivered', 'cancelled')`;

export async function loadFromDatabase(url: string) {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (err) {
    if ((err as { code?: string }).code === "ENOTFOUND") {
      throw new Error(
        'Không tìm thấy máy chủ database. Host "postgres" chỉ có bên trong mạng Docker:\n' +
          "  hãy chạy bằng  npm run docker -- gemini   (hoặc tools, claude)",
      );
    }
    throw err;
  }
  try {
    const dbName = (await client.query<{ db: string }>("SELECT current_database() AS db")).rows[0].db;

    const hubRows = (
      await client.query<{ id: string; code: string; name: string; lat: number; lng: number }>("SELECT id, code, name, lat, lng FROM hubs")
    ).rows;

    const driverRows = (
      await client.query<{
        user_id: string; code: string | null; hub_code: string; kind: "shipper" | "truck";
        capacity: number; load_base: number; on_duty: boolean; held: number; heading_to: string | null;
      }>(`
        SELECT s.user_id, s.code, h.code AS hub_code, s.kind, s.capacity, s.load_base, s.on_duty,
          (SELECT count(*)::int FROM shipment_legs l JOIN shipments sh ON sh.id = l.shipment_id
            WHERE ${HELD}) AS held,
          (SELECT th.code FROM shipment_legs l JOIN shipments sh ON sh.id = l.shipment_id
             JOIN hubs th ON th.id = l.to_hub_id
            WHERE ${HELD} AND l.mode = 'road'
            GROUP BY th.code ORDER BY count(*) DESC LIMIT 1) AS heading_to
        FROM shippers s JOIN hubs h ON h.id = s.hub_id`)
    ).rows;

    // Chỉ lấy lượt đang mở (đang hỏi hoặc đang chờ). Lượt đã xong không cần cho agent.
    const dispatchRows = (
      await client.query<{
        id: string; hub_code: string; to_hub_code: string | null; leg_kind: Dispatch["legKind"];
        status: Dispatch["status"]; round: number; created_at: Date; size: number;
      }>(`
        SELECT d.id, hf.code AS hub_code, ht.code AS to_hub_code, d.leg_kind, d.status, d.round, d.created_at,
          (SELECT count(*)::int FROM dispatch_items i WHERE i.dispatch_id = d.id AND i.active) AS size
        FROM dispatches d JOIN hubs hf ON hf.id = d.hub_id LEFT JOIN hubs ht ON ht.id = d.to_hub_id
        WHERE d.status IN ('offering', 'waiting')`)
    ).rows;

    // Lời mời của vòng hiện tại (vòng cũ không còn tính, giống luật thật).
    const offerRows = (
      await client.query<{ dispatch_id: string; driver_id: string; was_busy: boolean; status: Offer["status"]; created_at: Date }>(`
        SELECT o.dispatch_id, o.driver_id, o.was_busy, o.status, o.created_at
        FROM dispatch_offers o JOIN dispatches d ON d.id = o.dispatch_id AND o.round = d.round
        WHERE d.status IN ('offering', 'waiting')`)
    ).rows;

    const userIds = driverRows.map((r) => r.user_id);
    const positions = await readPositions(userIds);
    const names = await readNames(url, userIds);

    // Thay dữ liệu giả bằng dữ liệu thật (sửa ngay trong mảng, nơi khác đang dùng chung mảng này).
    NOW.setTime(Date.now());
    hubs.splice(0, hubs.length, ...hubRows.map((h) => ({ id: h.id, code: h.code, name: h.name, lat: Number(h.lat), lng: Number(h.lng) })));
    drivers.splice(
      0,
      drivers.length,
      ...driverRows.map(
        (r): Driver => ({
          userId: r.user_id,
          code: r.code ?? r.user_id, // người chưa có mã thì dùng mã người dùng
          // Tên chỉ để HIỆN cho kho (withNames). tools.ts không bao giờ gửi tên cho AI.
          name: names.get(r.user_id) ?? "",
          hubCode: r.hub_code,
          kind: r.kind,
          capacity: r.capacity,
          held: r.held,
          loadBase: r.load_base,
          onDuty: r.on_duty,
          headingTo: r.heading_to,
          distanceKm: null, // tính từ lat/lng khi cần (tools.ts: kmTo)
          lat: positions.get(r.user_id)?.lat ?? null,
          lng: positions.get(r.user_id)?.lng ?? null,
        }),
      ),
    );
    dispatches.splice(
      0,
      dispatches.length,
      ...dispatchRows.map(
        (r): Dispatch => ({
          id: r.id,
          hubCode: r.hub_code,
          toHubCode: r.to_hub_code,
          legKind: r.leg_kind,
          status: r.status,
          round: r.round,
          size: r.size,
          createdAt: r.created_at,
        }),
      ),
    );
    offers.splice(
      0,
      offers.length,
      ...offerRows.map(
        (r): Offer => ({ dispatchId: r.dispatch_id, driverId: r.driver_id, wasBusy: r.was_busy, status: r.status, createdAt: r.created_at }),
      ),
    );

    console.log(
      `📚 Đọc từ database "${dbName}": ${hubs.length} kho, ${drivers.length} người chở ` +
        `(${positions.size} có GPS, ${names.size} có tên), ${dispatches.length} lượt đang mở, ${offers.length} lời mời.`,
    );
  } finally {
    await client.end();
  }
}

/**
 * Vị trí GPS mới nhất của người chở, đọc từ Redis (khoá gps:driver:<userId>, giống trackingServices).
 * Trang /shipper gửi vị trí mỗi 30 giây khi bật "Nhận việc"; khoá tự hết hạn sau 10 phút.
 * Chỉ dùng lệnh ĐỌC (MGET). Không có REDIS_URL thì bỏ qua.
 */
async function readPositions(userIds: string[]): Promise<Map<string, { lat: number; lng: number }>> {
  const found = new Map<string, { lat: number; lng: number }>();
  const url = process.env.REDIS_URL;
  if (!url || userIds.length === 0) return found;
  const redis = new Redis(url, { maxRetriesPerRequest: 1, lazyConnect: true });
  try {
    await redis.connect();
    const raw = await redis.mget(userIds.map((id) => `gps:driver:${id}`));
    raw.forEach((value, i) => {
      if (!value) return;
      const p = JSON.parse(value) as { lat?: unknown; lng?: unknown };
      if (typeof p.lat === "number" && typeof p.lng === "number") found.set(userIds[i], { lat: p.lat, lng: p.lng });
    });
  } catch (err) {
    console.log(`  (Không đọc được GPS từ Redis: ${(err as Error).message}. Chạy tiếp, không có khoảng cách.)`);
  } finally {
    redis.disconnect();
  }
  return found;
}

/**
 * Tên người chở, đọc từ view agent_driver_names trong database người dùng
 * (chỉ có id + tên của tài khoản shipper; xem db/grant-driver-names.sql).
 * Chưa được cấp quyền thì bỏ qua: kho chỉ thấy mã.
 */
async function readNames(trackingUrl: string, userIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (userIds.length === 0) return found;
  const url = new URL(trackingUrl);
  url.pathname = "/ecommerce_users";
  const client = new pg.Client({ connectionString: url.toString() });
  try {
    await client.connect();
    const rows = (
      await client.query<{ user_id: string; name: string }>(
        "SELECT user_id, name FROM agent_driver_names WHERE user_id = ANY($1)",
        [userIds],
      )
    ).rows;
    for (const r of rows) found.set(r.user_id, r.name);
  } catch {
    // Chưa cấp quyền (chưa chạy db/grant-driver-names.sql): chỉ hiện mã, không sao.
  } finally {
    await client.end().catch(() => {});
  }
  return found;
}

/** Gọi ở đầu mỗi chương trình: có DATABASE_URL thì đọc database, không thì dùng dữ liệu giả. */
export async function loadData() {
  const url = process.env.DATABASE_URL;
  if (url) await loadFromDatabase(url);
  else console.log("📚 Không có DATABASE_URL: dùng dữ liệu giả trong data.ts.");
}
