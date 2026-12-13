import "dotenv/config";

export const config = {
  port: process.env.PORT ?? 3012,
  inventoryServiceUrl: process.env.INVENTORY_SERVICE_URL ?? "http://localhost:3003",
  promotionServiceUrl: process.env.PROMOTION_SERVICE_URL ?? "http://localhost:3006",
};
