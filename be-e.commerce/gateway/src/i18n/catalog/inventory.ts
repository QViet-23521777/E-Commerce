import type { CatalogEntry } from "../translate";

/**
 * inventoryServices (stock and products). Error codes (`SHOP_NOT_FOUND`…) are
 * `also` aliases: the service returns the code as `message`.
 */
export const INVENTORY_CATALOG: readonly CatalogEntry[] = [
  // Stock
  { key: "inventory.missingFields", en: "Missing required fields", vi: "Thiếu thông tin bắt buộc" },
  { key: "inventory.deleted", en: "Inventory deleted successfully", vi: "Đã xóa tồn kho" },
  { key: "inventory.itemsRequired", vi: "Danh sách sản phẩm không được để trống", en: "The item list can't be empty", also: ["items phải là một mảng không trống"] },
  { key: "inventory.itemShape", vi: "Mỗi sản phẩm cần có mã tồn kho và số lượng", en: "Each item needs a stock ID and a quantity", also: ["Mỗi item phải có inventoryId và quantity"] },
  { key: "inventory.eligible", vi: "Tồn kho đủ điều kiện", en: "Stock is sufficient", also: ["Inventory đủ điều kiện"] },
  { key: "inventory.quantityRequired", vi: "Vui lòng nhập số lượng", en: "Please enter a quantity", also: ["quantity là bắt buộc"] },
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
  { key: "inventory.typeRequired", vi: "Thiếu loại sản phẩm", en: "A type is required", also: ["type là bắt buộc"] },
  { key: "inventory.keywordRequired", vi: "Từ khóa tìm kiếm là bắt buộc", en: "A search keyword is required" },
  { key: "inventory.keywordTooShort", vi: "Từ khóa phải có ít nhất 2 ký tự", en: "The keyword must be at least 2 characters long" },
  { key: "inventory.ratingRequired", vi: "Vui lòng chọn số sao (1-5)", en: "Please choose a rating from 1 to 5", also: ["rating là bắt buộc (1-5)"] },
  { key: "inventory.reviewTextInvalid", vi: "Nội dung hoặc tác giả đánh giá không hợp lệ", en: "The review text or author is invalid", also: ["text hoặc author không hợp lệ"] },
  { key: "inventory.limitNotNumber", vi: "Giới hạn phải là một số", en: "The limit must be a number", also: ["limit phải là số"] },
  { key: "inventory.limitTooSmall", vi: "Giới hạn phải lớn hơn 0", en: "The limit must be greater than 0", also: ["limit phải lớn hơn 0"] },

  // Reviews (codes returned as `message`)
  { key: "inventory.reviewNotFound", en: "Review not found", vi: "Không tìm thấy đánh giá", also: ["REVIEW_NOT_FOUND"] },
  { key: "inventory.reviewForbidden", en: "You can't act on this review", vi: "Bạn không có quyền với đánh giá này", also: ["FORBIDDEN"] },
  { key: "inventory.emptyReply", en: "Reply can't be empty", vi: "Nội dung phản hồi không được để trống", also: ["EMPTY_REPLY"] },
  { key: "inventory.invalidStatus", en: "Invalid status", vi: "Trạng thái không hợp lệ", also: ["INVALID_STATUS"] },
];
