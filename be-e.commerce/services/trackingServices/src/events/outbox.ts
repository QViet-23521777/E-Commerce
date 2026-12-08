import { Kafka, logLevel, Producer } from "kafkajs";
import { asc, inArray, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { outbox } from "../db/schema";

export type Send = (topic: string, messages: { key: string; value: string }[]) => Promise<void>;

/**
 * Publishes one batch of unpublished outbox rows. The transaction (and its row locks)
 * is held across `send`, so a second relay instance skips these rows; a failed send
 * rolls back and leaves them unpublished.
 */
export async function relayOnce(
  db: NodePgDatabase<typeof schema>,
  send: Send,
  batch = 100,
): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.id))
      .limit(batch)
      .for("update", { skipLocked: true });
    if (rows.length === 0) return 0;

    const byTopic = new Map<string, { key: string; value: string }[]>();
    for (const r of rows) {
      const list = byTopic.get(r.topic) ?? [];
      list.push({ key: r.key, value: JSON.stringify(r.payload) });
      byTopic.set(r.topic, list);
    }
    for (const [topic, messages] of byTopic) await send(topic, messages);

    await tx
      .update(outbox)
      .set({ publishedAt: sql`now()` })
      .where(inArray(outbox.id, rows.map((r) => r.id)));
    return rows.length;
  });
}

/** Polls the outbox and publishes to Kafka. Returns a stop function. */
export function startOutboxRelay(
  db: NodePgDatabase<typeof schema>,
  broker: string,
  intervalMs = 1000,
): () => Promise<void> {
  const kafka = new Kafka({ clientId: "tracking-service", brokers: [broker], logLevel: logLevel.ERROR });
  const producer: Producer = kafka.producer();
  let connected = false;
  let running = false;

  const send: Send = async (topic, messages) => {
    await producer.send({ topic, messages });
  };

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!connected) {
        await producer.connect();
        connected = true;
      }
      await relayOnce(db, send);
    } catch (err) {
      console.error("[tracking] outbox relay failed, retrying next tick:", (err as Error).message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  return async () => {
    clearInterval(timer);
    while (running) await new Promise((r) => setTimeout(r, 20));
    await producer.disconnect().catch(() => {});
  };
}
