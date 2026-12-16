/**
 * Reward points one unit at this price earns. Same rule as pointsForAmount in
 * payment-service (wallet.service.ts), which awards the real points on the
 * amount paid; change both together.
 */
export const pointsForPrice = (price: number): number => Math.floor((Number(price) || 0) / 1000);
