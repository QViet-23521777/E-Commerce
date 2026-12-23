import { apiRequest } from "./api";
import { toUIProduct, type UIProduct } from "./products";

/**
 * Recommendation rails. The server does the work (inventory-service scores the
 * catalogue against the buyer's history); one request returns ready products.
 * Every helper degrades to empty lists, so a missing rail never breaks a page.
 */

type BackendProduct = Parameters<typeof toUIProduct>[0];

interface HomeResponse {
  recommended?: BackendProduct[];
  recentlyViewed?: BackendProduct[];
}

export interface HomeRecommendations {
  recommended: UIProduct[];
  recentlyViewed: UIProduct[];
}

/** "Recommended for You" and "Recently Viewed" of the signed-in buyer. */
export async function fetchHomeRecommendations(limit = 12): Promise<HomeRecommendations> {
  try {
    const res = await apiRequest<HomeResponse>(`/api/recommendations/home?limit=${limit}`, {
      method: "GET", // i18n-ignore HTTP method
      // Optional content: an expired session must not throw the visitor off
      // the public home page.
      redirectOn401: false,
    });
    return {
      recommended: (res.recommended ?? []).map(toUIProduct),
      recentlyViewed: (res.recentlyViewed ?? []).map(toUIProduct),
    };
  } catch {
    return { recommended: [], recentlyViewed: [] };
  }
}

/** "Customers who bought this also bought …" for a product detail page. */
export async function fetchAlsoBought(productId: string, limit = 8): Promise<UIProduct[]> {
  try {
    const res = await apiRequest<{ data?: BackendProduct[] }>(
      `/api/recommendations/also-bought/${encodeURIComponent(productId)}?limit=${limit}`,
      { method: "GET", redirectOn401: false }, // i18n-ignore HTTP method
    );
    return (res.data ?? []).map(toUIProduct);
  } catch {
    return [];
  }
}
