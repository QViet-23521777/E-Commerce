export type LegShape = "path" | "straight" | "arc";

/** How the map draws a leg: air and sea fly an arc, a leg with a road polyline follows it, the rest is a straight line. */
export const legShape = (mode: string, polyline: string | null): LegShape =>
  mode === "air" || mode === "sea" ? "arc" : polyline ? "path" : "straight";
