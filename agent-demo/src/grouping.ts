// AI ĐI CHUNG VỚI AI? Phần tính toán thuần: không đọc database, không gọi mạng, nên dễ kiểm tra.
//
// Luật: kiện mới thì GIAO NGAY. Chỉ gom khi (a) nhiều kiện cùng hướng sẵn sàng cùng lúc,
// hoặc (b) nhiều lượt cùng hướng đều đang chờ vì không ai nhận.
//
// "points" là vị trí ĐÃ LÀM MỜ (sai số khoảng 1 km), máy chủ không cho agent biết địa chỉ thật.

export type Point = { lat: number; lng: number };
export type Heading = {
  hubId: string;
  toHubId: string | null;
  legKind: "pickup" | "transfer" | "last_mile";
  points: Point[];
  shop: string | null;
};
export type Queue = {
  parcels: (Heading & { orderId: string })[];
  waiting: (Heading & { dispatchId: string; count: number; createdAt: string })[];
  loading: (Heading & { driverId: string; driverCode: string | null; count: number })[];
};
export type Send = { hubId: string; orderIds: string[]; preferredDriverId?: string; detail: string };
export type Group = { dispatchIds: string[]; detail: string };

/** Máy chủ cũng chặn ở đúng số này. */
export const MAX_LOAD = 30;
const MAX_GROUP = 20;

export const km = (a: Point, b: Point): number => {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/** Cùng hướng: mọi điểm của hai bên đều cách nhau không quá `maxKm`, nên nhóm không bị kéo dài ra mãi. */
export const sameWay = (a: Heading, b: Heading, maxKm: number): boolean => {
  if (a.hubId !== b.hubId || a.toHubId !== b.toHubId || a.legKind !== b.legKind) return false;
  if (a.legKind === "transfer") return true;
  if (a.legKind === "pickup") return a.shop !== null && a.shop === b.shop;
  return a.points.length > 0 && b.points.length > 0 && a.points.every((p) => b.points.every((q) => km(p, q) <= maxKm));
};

type Sized = Heading & { size: number };

/** Xếp lần lượt từng món vào nhóm đầu tiên cùng hướng với MỌI món trong nhóm và còn chỗ. */
const clusters = <T extends Sized>(items: T[], maxKm: number, maxItems: number): T[][] => {
  const groups: T[][] = [];
  for (const item of items) {
    const home = groups.find(
      (g) =>
        g.length < maxItems &&
        g.reduce((n, x) => n + x.size, item.size) <= MAX_LOAD &&
        // Lượt có kiện không ghim vị trí: không biết kiện đó ở đâu nên không gom.
        g.every((x) => pinned(x) && pinned(item) && sameWay(x, item, maxKm)),
    );
    if (home) home.push(item);
    else groups.push([item]);
  }
  return groups;
};
const pinned = (x: Sized) => x.legKind !== "last_mile" || x.points.length === x.size;

const why = (h: Heading, maxKm: number) =>
  h.legKind === "transfer" ? "cùng kho đến" : h.legKind === "pickup" ? "cùng một shop" : `cách nhau không quá khoảng ${maxKm} km`;

export const planSends = (q: Queue, maxKm: number): Send[] =>
  clusters(q.parcels.map((p) => ({ ...p, size: 1 })), maxKm, MAX_LOAD).map((g) => {
    // Người đã nhận hàng cùng hướng mà chưa rời kho: đi thêm vài kiện tiện hơn gọi người mới.
    const near = q.loading.find((l) => g.every((p) => sameWay(p, l, maxKm)));
    const reasons = [
      g.length > 1 ? `${g.length} kiện sẵn sàng cùng lúc, ${why(g[0], maxKm)}, nên đi chung một lượt.` : "Kiện sẵn sàng nên giao ngay.",
      near
        ? `Ưu tiên hỏi ${near.driverCode ?? "người chở"} trước nếu còn chỗ, vì đã nhận hàng cùng hướng và chưa rời kho.`
        : "Hỏi người rảnh và gần kho nhất trước.",
    ];
    return {
      hubId: g[0].hubId,
      orderIds: g.map((p) => p.orderId),
      ...(near ? { preferredDriverId: near.driverId } : {}),
      detail: reasons.join(" "),
    };
  });

export const planGroups = (q: Queue, maxKm: number): Group[] =>
  clusters(q.waiting.map((w) => ({ ...w, size: w.count })), maxKm, MAX_GROUP)
    .filter((g) => g.length > 1)
    .map((g) => ({
      dispatchIds: g.map((w) => w.dispatchId),
      detail: `${g.length} lượt chưa ai nhận, ${why(g[0], maxKm)}, nên gom thành một lượt ${g.reduce((n, w) => n + w.count, 0)} kiện và mời lại từ đầu.`,
    }));
