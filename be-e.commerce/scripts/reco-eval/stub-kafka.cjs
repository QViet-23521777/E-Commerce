// Preloaded into activity-service by stack.mjs: no broker in the throwaway
// stack, and the only consumer of this topic just logs the message.
const path = require("node:path");
const { kafkaService } = require(path.join(process.cwd(), "src/services/kafka.service.ts"));
kafkaService.publishActivity = async () => {};
