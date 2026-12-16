import { deleteHistory, saveEvents } from "./activity.store";
import { redisService } from "./redis.service";
import { kafkaService } from "./kafka.service";
import { ActivityType, UserActivity } from "./redis.service";

const flushBatch = async (userId: string) => {
  const queue = redisService.getQueue(userId);
  if (queue.length === 0) return { flushed: 0 };

  const flushedCount = queue.length;
  // Emptied before the write so events arriving meanwhile are not stored twice.
  redisService.clearQueue(userId);

  try {
    await saveEvents(userId, queue);
  } catch (error) {
    redisService.requeue(userId, queue);
    throw error;
  }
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

/** For flushes nobody asked for: the events stay queued, so a failure can wait. */
const tryFlush = async (userId: string) => {
  try {
    return (await flushBatch(userId)).flushed;
  } catch (error) {
    console.error("[activity] flush failed:", error instanceof Error ? error.message : error);
    return 0;
  }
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

  // Full means earlier flushes failed: try again before refusing the event.
  if (redisService.getQueue(data.userId).length >= 20) await tryFlush(data.userId);
  const queueSize = redisService.getQueue(data.userId).length;
  if (queueSize >= 20) {
    return {
      queued: false,
      message: "Queue đã đầy 20 events, vui lòng flush trước",
      queueSize,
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
    const flushed = await tryFlush(data.userId);
    return {
      queued: true,
      message: flushed ? "Đủ 10 events → đã flush" : "Đã thêm vào queue, sẽ flush lại sau",
      flushed,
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

/** A deleted account leaves nothing here: queue first, so no flush can write it back. */
export const eraseUser = async (userId: string): Promise<number> => {
  redisService.clearQueue(userId);
  const erased = await deleteHistory(userId);
  await redisService.deleteHistory(userId);
  return erased;
};

export const clearActivity = async (userId: string) => {
  const queueSize = redisService.getQueue(userId).length;
  redisService.clearQueue(userId);
  return {
    success: true,
    message: `Đã xóa ${queueSize} events khỏi queue`,
  };
};
