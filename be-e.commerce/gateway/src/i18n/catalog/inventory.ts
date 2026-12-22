import type { CatalogEntry } from "../translate";

/**
 * inventoryServices (stock and products). Error codes (`SHOP_NOT_FOUND`…) are
 * `also` aliases: the service returns the code as `message`.
 */
export const INVENTORY_CATALOG: readonly CatalogEntry[] = [
  // Stock
  { key: "inventory.missingFields", en: "Missing required fields", vi: "Thiếu thông tin bắt buộc" },
  { key: "inventory.deleted", en: "Inventory deleted successfully", vi: "Đã xoá tồn kho" },
  { key: "inventory.itemsRequired", vi: "items phải là một mảng không trống", en: "items must be a non-empty array" },
  { key: "inventory.itemShape", vi: "Mỗi item phải có inventoryId và quantity", en: "Each item needs an inventoryId and a quantity" },
  { key: "inventory.eligible", vi: "Inventory đủ điều kiện", en: "Stock is sufficient" },
  { key: "inventory.quantityRequired", vi: "quantity là bắt buộc", en: "quantity is required" },
  { key: "inventory.invalidQuantity", en: "Invalid quantity", vi: "Số lượng không hợp lệ" },
  { key: "inventory.alreadyExists", en: "Inventory already exists for this product", vi: "Sản phẩm này đã có tồn kho" },
  { key: "inventory.notFound", en: "Inventory not found", vi: "Không tìm thấy tồn kho", also: ["No inventory found"] },
  {
    key: "inventory.insufficientOrNotFound",
    en: "Insufficient inventory or Inventory not found",
    vi: "Không đủ hàng trong kho hoặc không tìm thấy tồn kho",
  },
  { key: "inventory.shopNotFound", en: "Shop not found", vi: "Không tìm thấy cửa hàng", also: ["SHOP_NOT_FOUND"] },
  { key: "inventory.notFoundFor", en: "Inventory not found for {id}", vi: "Không tìm thấy tồn kho cho mã {id}" },
  { key: "inventory.insufficientFor", en: "Insufficient inventory for {name}", vi: "{name} không đủ hàng trong kho" },
  {
    key: "inventory.insufficientOrNotFoundFor",
    en: "Insufficient inventory or not found for {id}",
    vi: "Không đủ hàng hoặc không tìm thấy tồn kho cho mã {id}",
  },

  // Products and search
  { key: "inventory.typeRequired", vi: "type là bắt buộc", en: "type is required" },
  { key: "inventory.keywordRequired", vi: "Từ khóa tìm kiếm là bắt buộc", en: "A search keyword is required" },
  { key: "inventory.keywordTooShort", vi: "Từ khóa phải có ít nhất 2 ký tự", en: "The keyword must be at least 2 characters long" },
  { key: "inventory.ratingRequired", vi: "rating là bắt buộc (1-5)", en: "A rating from 1 to 5 is required" },
  { key: "inventory.reviewTextInvalid", vi: "text hoặc author không hợp lệ", en: "The review text or author is invalid" },
  { key: "inventory.limitNotNumber", vi: "limit phải là số", en: "limit must be a number" },
  { key: "inventory.limitTooSmall", vi: "limit phải lớn hơn 0", en: "limit must be greater than 0" },

  // Reviews (codes returned as `message`)
  { key: "inventory.reviewNotFound", en: "Review not found", vi: "Không tìm thấy đánh giá", also: ["REVIEW_NOT_FOUND"] },
  { key: "inventory.reviewForbidden", en: "You can't act on this review", vi: "Bạn không có quyền với đánh giá này", also: ["FORBIDDEN"] },
  { key: "inventory.emptyReply", en: "Reply can't be empty", vi: "Nội dung phản hồi không được để trống", also: ["EMPTY_REPLY"] },
  { key: "inventory.invalidStatus", en: "Invalid status", vi: "Trạng thái không hợp lệ", also: ["INVALID_STATUS"] },
];
