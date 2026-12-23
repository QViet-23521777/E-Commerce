import { test } from "node:test";
import assert from "node:assert/strict";
import { filterFeedback } from "../lib/feedbackTabs.ts";
import type { Feedback } from "../lib/support.ts";

const make = (id: string, status: Feedback["status"]): Feedback => ({
  id,
  author: "A",
  email: "a@x.vn",
  subject: "s",
  message: "m",
  rating: 5,
  status,
  urgent: false,
  reply: "",
});

const list = [make("1", "open"), make("2", "resolved"), make("3", "open")];
const ids = (tab: "all" | "open" | "resolved") => filterFeedback(list, tab).map((f) => f.id);

test("all returns every item", () => {
  assert.deepEqual(ids("all"), ["1", "2", "3"]);
});

test("open returns only open items", () => {
  assert.deepEqual(ids("open"), ["1", "3"]);
});

test("resolved returns only resolved items", () => {
  assert.deepEqual(ids("resolved"), ["2"]);
});
