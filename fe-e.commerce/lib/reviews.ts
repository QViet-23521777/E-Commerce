import { apiRequest } from "./api";

/**
 * Review replies & moderation. Every review has its own `id` (returned on the
 * storefront product payload and in the seller/admin lists), and that id is
 * what the reply/report/moderate calls address. Seller-reply and
 * admin-moderation calls carry the per-portal token via apiRequest.
 */

export interface ReviewReply {
  body: string;
  author: string;
  at: string;
}

export interface SellerReviewRow {
  productId: string;
  productName: string;
  productImage?: string;
  id: string;
  author: string;
  rating: number;
  text: string;
  date: string;
  reply?: ReviewReply | null;
  hidden: boolean;
  reportedCount: number;
}

/** Seller posts a public reply to a review on one of their products. */
export async function replyToReview(
  productId: string,
  reviewId: string,
  body: string,
): Promise<void> {
  await apiRequest(
    `/api/products/${encodeURIComponent(productId)}/reviews/${encodeURIComponent(reviewId)}/reply`,
    { method: "POST", body: { body } }, // i18n-ignore HTTP method
  );
}

/** Buyer flags a review for moderation. */
export async function reportReview(
  productId: string,
  reviewId: string,
): Promise<void> {
  await apiRequest(
    `/api/products/${encodeURIComponent(productId)}/reviews/${encodeURIComponent(reviewId)}/report`,
    { method: "POST" }, // i18n-ignore HTTP method
  );
}

/** Admin hides or unhides a review. */
export async function moderateReview(
  productId: string,
  reviewId: string,
  hidden: boolean,
): Promise<void> {
  await apiRequest(
    `/api/products/${encodeURIComponent(productId)}/reviews/${encodeURIComponent(reviewId)}/moderate`,
    { method: "PATCH", body: { hidden } }, // i18n-ignore HTTP method
  );
}

/** All reviews across the signed-in seller's products. */
export async function fetchSellerReviews(): Promise<SellerReviewRow[]> {
  try {
    const res = await apiRequest<{ success: boolean; data: SellerReviewRow[] }>(
      `/api/products/reviews/seller`,
      { method: "GET" }, // i18n-ignore HTTP method
    );
    return Array.isArray(res.data) ? res.data : [];
  } catch {
    return [];
  }
}

/** Reported / hidden reviews across the catalogue (admin moderation queue). */
export async function fetchReportedReviews(): Promise<SellerReviewRow[]> {
  try {
    const res = await apiRequest<{ success: boolean; data: SellerReviewRow[] }>(
      `/api/products/reviews/reported`,
      { method: "GET" }, // i18n-ignore HTTP method
    );
    return Array.isArray(res.data) ? res.data : [];
  } catch {
    return [];
  }
}
