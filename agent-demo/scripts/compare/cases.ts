// BỘ ĐƠN MẪU, dữ liệu giả sinh từ số hạt cố định nên lần nào chạy cũng giống nhau.
import { HUB, random, type Man, type Order, type Scene } from "./sim.js";

type R = () => number;
const place = (n: number, e: number) => ({ lat: HUB.lat + n / 111, lng: HUB.lng + e / 109 });
const order = (id: number, at: { lat: number; lng: number }, o: Partial<Order> = {}): Order => ({ id: `k${id}`, at, comes: 0, due: null, appointment: false, pin: true, ...o });
/** Khách hay ở thành cụm: vài khu đông, còn lại rải rác. */
const homes = (r: R, n: number, km: number, areas = 4) => {
  const centres = Array.from({ length: areas }, () => [(r() * 2 - 1) * km, (r() * 2 - 1) * km]);
  return Array.from({ length: n }, () => {
    if (r() < 0.3) return place((r() * 2 - 1) * km, (r() * 2 - 1) * km);
    const [a, b] = centres[Math.floor(r() * areas)];
    return place(a + (r() + r() - 1) * 1.6, b + (r() + r() - 1) * 1.6);
  });
};
const men = (n: number, room: (i: number) => number): Man[] => Array.from({ length: n }, (_, i) => ({ id: `SP-${String(i + 1).padStart(3, "0")}`, room: room(i) }));

export const randomCases = (count: number, seed = 1000): Scene[] =>
  Array.from({ length: count }, (_, i) => {
    const r = random(seed + i * 77);
    const n = 5 + Math.floor(r() * 31);
    return {
      name: `ngau-nhien-${i + 1}`,
      title: `Ngẫu nhiên ${i + 1}`,
      orders: homes(r, n, 5 + r() * 4).map((at, k) => {
        const x = r();
        return order(k, at, x < 0.1 ? { due: 60 + r() * 120, appointment: true } : x < 0.4 ? { due: 40 + r() * 200 } : {});
      }),
      men: men(2 + Math.floor(r() * 5), () => 5 + Math.floor(r() * 26)),
    };
  });

export const scenes = (seed = 4242): Scene[] => {
  const r = random(seed);
  return [
    { name: "don-dap", title: "300 đơn ập tới cùng lúc, 12 shipper", orders: homes(r, 300, 8, 8).map((at, i) => order(i, at, r() < 0.3 ? { due: 90 + r() * 300 } : {})), men: men(12, () => 30) },
    { name: "tung-dot", title: "400 đơn tới liên tục trong 2 giờ, 14 shipper", orders: homes(r, 400, 8, 8).map((at, i) => order(i, at, { comes: Math.floor(r() * 120), due: r() < 0.3 ? 150 + r() * 300 : null })), men: men(14, () => 30) },
    { name: "chung-cu", title: "45 đơn cùng một chung cư", orders: Array.from({ length: 45 }, (_, i) => order(i, place(4, 2))), men: men(3, (i) => [50, 30, 30][i]) },
    { name: "gan-day", title: "Ai cũng gần đầy xe, mỗi người còn 4 chỗ", orders: homes(r, 24, 5, 2).map((at, i) => order(i, at, i % 4 ? {} : { due: 60 + i * 3 })), men: men(6, () => 4) },
    { name: "mot-nguoi", title: "40 đơn mà chỉ có 1 shipper", orders: homes(r, 40, 6, 4).map((at, i) => order(i, at, i % 5 ? {} : { due: 60 + i * 4 })), men: men(1, () => 30) },
    { name: "le-xa", title: "Đơn lẻ nằm xa về bốn phía", orders: [[14, 0], [-13, 1], [1, 15], [0, -14], [13, 2], [2, 14], [-14, 0], [1, -13]].map(([a, b], i) => order(i, place(a, b))), men: men(5, () => 30) },
    { name: "gap", title: "30 đơn, hầu hết phải giao trong 1 giờ", orders: homes(r, 30, 5, 5).map((at, i) => order(i, at, i % 6 ? { due: 30 + r() * 30, appointment: i % 3 === 0 } : {})), men: men(6, () => 30) },
    { name: "khong-ghim", title: "Một nửa đơn không ghim vị trí", orders: homes(r, 20, 5, 3).map((at, i) => order(i, at, { pin: i % 2 === 0 })), men: men(5, () => 30) },
    { name: "tu-choi", title: "Shipper từ chối một nửa số lời mời", orders: homes(r, 40, 6, 4).map((at, i) => order(i, at, i % 4 ? {} : { due: 90 + i * 4 })), men: men(6, () => 30), declines: 0.5 },
  ];
};
