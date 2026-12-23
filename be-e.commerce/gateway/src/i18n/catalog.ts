import type { CatalogEntry } from "./translate";
import { ACTIVITY_CATALOG } from "./catalog/activity";
import { CART_CATALOG } from "./catalog/cart";
import { CHAT_CATALOG } from "./catalog/chat";
import { COMMON_CATALOG } from "./catalog/common";
import { GATEWAY_CATALOG } from "./catalog/gateway";
import { INVENTORY_CATALOG } from "./catalog/inventory";
import { MEDIA_CATALOG } from "./catalog/media";
import { PAYMENT_CATALOG } from "./catalog/payment";
import { PROMOTION_CATALOG } from "./catalog/promotion";
import { MAIL_CATALOG } from "./catalog/mail";
import { SUPPORT_CATALOG } from "./catalog/support";
import { TRACKING_CATALOG } from "./catalog/tracking";
import { USER_CATALOG } from "./catalog/user";

/** Every user-facing sentence the backend writes itself, one file per service under ./catalog. */
export const CATALOG: readonly CatalogEntry[] = [
  ...GATEWAY_CATALOG,
  ...COMMON_CATALOG,
  ...USER_CATALOG,
  ...CART_CATALOG,
  ...PAYMENT_CATALOG,
  ...PROMOTION_CATALOG,
  ...INVENTORY_CATALOG,
  ...CHAT_CATALOG,
  ...SUPPORT_CATALOG,
  ...ACTIVITY_CATALOG,
  ...MEDIA_CATALOG,
  ...TRACKING_CATALOG,
  ...MAIL_CATALOG,
];
