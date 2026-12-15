import { saveEvents } from "./activity.store";
import { redisService } from "./redis.service";
import { kafkaService } from "./kafka.service";
import { ActivityType, UserActivity } from "./redis.service";

const flushBatch = async (userId: string) => {
  const queue = redisService.getQueue(userId);
  if (queue.length === 0) return { flushed: 0 };

  const flushedCount = queue.length;
  redisService.clearQueue(userId);

  await saveEvents(userId, queue);
  for (const event of queue) {
    switch (event.activity) {
      case "view":
        if (event.productId)
          await redisService.addRecentView(userId, event.productId);
        break;
      case "search":
        if (event.keyword)
          await redisService.addSearchHistory(userId, event.keyword);
        break;
      case "buy":
        if (event.productId)
          await redisService.addRecentPurchase(userId, event.productId);
        break;
      case "click":
        if (event.productId)
          await redisService.addClick(userId, event.productId);
        break;
    }
  }
  console.log(
    `Flushed ${flushedCount} events for userId ${userId}, queue: `,
    queue,
  ); //ở đây có nhưng vào services thì không track được
  try {
    await kafkaService.publishActivity({
      userId,
      events: queue,
      totalEvents: flushedCount,
      timestamp: new Date(),
    });
  } catch (err) {
    console.warn("⚠️ Kafka unavailable, skipping publish");
  }

  return { flushed: flushedCount };
};

export const addActivity = async (data: {
  userId: string;
  activity: ActivityType;
  productId?: string;
  keyword?: string;
  categoryId?: string;
  metadata?: Record<string, unknown>;
}) => {
  if (!data.activity) {
    return {
      queued: false,
      message: "Thiếu field activity (view | buy | search | click)",
      queueSize: 0,
    };
  }

  const queue = redisService.getQueue(data.userId);

  if (queue.length >= 20) {
    return {
      queued: false,
      message: "Queue đã đầy 20 events, vui lòng flush trước",
      queueSize: queue.length,
    };
  }

  const event: UserActivity = {
    activity: data.activity,
    productId: data.productId,
    keyword: data.keyword,
    timestamp: Date.now(),
    count: 0,
  };

  const shouldFlush = redisService.addToQueue(data.userId, event);

  if (shouldFlush) {
    const result = await flushBatch(data.userId);
    return {
      queued: true,
      message: "Đủ 10 events → đã flush",
      flushed: result.flushed,
      queueSize: redisService.getQueue(data.userId).length,
    };
  }

  return {
    queued: true,
    message: "Đã thêm vào queue",
    queueSize: redisService.getQueue(data.userId).length,
  };
};

export const flushActivity = async (userId: string) => {
  const queue = redisService.getQueue(userId);

  if (queue.length === 0) {
    return { success: false, message: "Queue đang trống" };
  }

  const result = await flushBatch(userId);

  return {
    success: true,
    message: `Đã flush ${result.flushed} events`,
    flushed: result.flushed,
  };
};

export const getQueueStatus = async (userId: string) => {
  const queue = redisService.getQueue(userId);
  return {
    userId,
    queueSize: queue.length,
    events: queue,
  };
};

export { getActivityHistory } from "./activity.store";

export const getRecentActivities = async (userId: string) => {
  const [views, searches, purchases, clicks] = await Promise.all([
    redisService.getHistoryByActivity(userId, "view"),
    redisService.getHistoryByActivity(userId, "search"),
    redisService.getHistoryByActivity(userId, "buy"),
    redisService.getHistoryByActivity(userId, "click"),
  ]);

  return { userId, views, searches, purchases, clicks };
};

export { getAlsoBought } from "./activity.store";

export const clearActivity = async (userId: string) => {
  const queueSize = redisService.getQueue(userId).length;
  redisService.clearQueue(userId);
  return {
    success: true,
    message: `Đã xóa ${queueSize} events khỏi queue`,
  };
};
