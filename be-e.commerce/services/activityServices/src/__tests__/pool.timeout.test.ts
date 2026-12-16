import "./helpers/db";

// A hung Postgres (paused, network partition) never answers a query sent on an
// already-open pooled connection: statement_timeout is enforced by the server,
// so only a client-side query_timeout cuts the wait (Review Focus 5).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, getDb } from "../db/client";
import { rethrowDb } from "../db/pgErrors";

after(closeDb);

test("pool has a client-side query timeout", () => {
  assert.equal((getDb() as any).$client.options.query_timeout, 10000);
});

test("a client-side query timeout reads as Database unavailable", async () => {
  await assert.rejects(
    Promise.resolve().then(() => rethrowDb(new Error("Query read timeout"))),
    { message: "Database unavailable" },
  );
});
