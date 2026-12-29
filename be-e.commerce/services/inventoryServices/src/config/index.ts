import dotenv from "dotenv";
dotenv.config();

export const config = {
  port: process.env.PORT || 3003,
  nodeEnv: process.env.NODE_ENV || "development",
  internalSecret: process.env.INTERNAL_SECRET || "",
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
  },
  // Source of user signals for the recommendations.
  activityServiceUrl: process.env.ACTIVITY_SERVICE_URL || "http://localhost:3004",

  // Source of the shop names for the search.
  userServiceUrl: process.env.USER_SERVICE_URL || "http://localhost:3001",

  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",

  kafkaBroker: process.env.KAFKA_BROKER || "localhost:9092",
  kafkaTopic: process.env.KAFKA_TOPIC || "user-events",
};
