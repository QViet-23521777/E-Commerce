import dotenv from "dotenv";
dotenv.config();

export const config = {
  port: process.env.PORT || 3011,
  // Optional: without it hub links get no road polyline.
  get osrmUrl() {
    return process.env.OSRM_URL;
  },
};
