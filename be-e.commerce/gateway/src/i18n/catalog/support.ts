import type { CatalogEntry } from "../translate";

/** supportServices (categories, feedback, seller bank). Controller errors are Vietnamese originals. */
export const SUPPORT_CATALOG: readonly CatalogEntry[] = [
  // Categories
  { key: "support.categoriesLoadFailed", vi: "Lỗi khi tải danh mục", en: "Couldn't load categories" },
  { key: "support.labelRequired", vi: "Vui lòng nhập tên danh mục", en: "Please enter a category name", also: ["label là bắt buộc"] },
  { key: "support.slugExists", vi: "Slug danh mục đã tồn tại", en: "This category slug already exists" },
  { key: "support.categoryCreateFailed", vi: "Lỗi khi tạo danh mục", en: "Couldn't create the category" },
  { key: "support.categoryNotFound", vi: "Không tìm thấy danh mục", en: "Category not found" },
  { key: "support.categoryUpdateFailed", vi: "Lỗi khi cập nhật danh mục", en: "Couldn't update the category" },
  { key: "support.categoryDeleteFailed", vi: "Lỗi khi xóa danh mục", en: "Couldn't delete the category" },
  { key: "support.orderNotInteger", vi: "Thứ tự phải là số nguyên", en: "The order must be a whole number", also: ["order must be an integer"] },
  { key: "support.invalidCategory", en: "Invalid category", vi: "Danh mục không hợp lệ" },

  // Feedback
  { key: "support.subjectAndMessageRequired", vi: "Vui lòng nhập tiêu đề và nội dung", en: "Please enter a subject and a message", also: ["subject và message là bắt buộc"] },
  { key: "support.feedbackSendFailed", vi: "Lỗi khi gửi phản hồi", en: "Couldn't send your feedback" },
  { key: "support.feedbackLoadFailed", vi: "Lỗi khi tải phản hồi", en: "Couldn't load feedback" },
  { key: "support.feedbackNotFound", vi: "Không tìm thấy phản hồi", en: "Feedback not found" },
  { key: "support.feedbackUpdateFailed", vi: "Lỗi khi cập nhật phản hồi", en: "Couldn't update the feedback" },
  { key: "support.invalidFeedback", en: "Invalid feedback", vi: "Phản hồi không hợp lệ" },

  // Seller bank account
  { key: "support.bankLoadFailed", vi: "Lỗi khi tải tài khoản ngân hàng", en: "Couldn't load the bank account" },
  { key: "support.bankSaveFailed", vi: "Lỗi khi lưu tài khoản ngân hàng", en: "Couldn't save the bank account" },
  { key: "support.invalidBankDetails", en: "Invalid bank details", vi: "Thông tin ngân hàng không hợp lệ" },
];
