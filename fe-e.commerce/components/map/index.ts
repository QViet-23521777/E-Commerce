"use client";

// Leaflet needs `window`: the map components load on the client only.
import dynamic from "next/dynamic";

export const TrackingMap = dynamic(() => import("./TrackingMap"), { ssr: false });
export const PinPicker = dynamic(() => import("./PinPicker"), { ssr: false });
export type { Pin } from "./PinPicker";
export const ShipperMap = dynamic(() => import("./ShipperMap"), { ssr: false });
