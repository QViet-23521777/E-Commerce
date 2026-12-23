import type { CatalogEntry } from "../translate";

/** cartServices. Controller errors are Vietnamese originals; service errors are English. */
export const CART_CATALOG: readonly CatalogEntry[] = [
  { key: "cart.loadFailed", vi: "Lỗi khi lấy giỏ hàng", en: "Couldn't load your cart" },
  { key: "cart.saveFailed", vi: "Lỗi khi lưu giỏ hàng", en: "Couldn't save your cart" },
  { key: "cart.clearFailed", vi: "Lỗi khi xóa giỏ hàng", en: "Couldn't clear your cart" },
  { key: "cart.mergeFailed", vi: "Lỗi khi hợp nhất giỏ hàng", en: "Couldn't merge your carts" },
  { key: "cart.orderSaveFailed", vi: "Lỗi khi lưu đơn hàng", en: "Couldn't save your order" },
  { key: "cart.orderLoadFailed", vi: "Lỗi khi lấy đơn hàng", en: "Couldn't load your order" },
  { key: "cart.invalidItem", en: "Invalid cart item", vi: "Sản phẩm trong giỏ hàng không hợp lệ" },
  { key: "cart.invalidCoupon", en: "Invalid coupon code", vi: "Mã giảm giá không hợp lệ" },
  { key: "cart.invalidOrderId", en: "Invalid orderId", vi: "Mã đơn hàng không hợp lệ" },
];
