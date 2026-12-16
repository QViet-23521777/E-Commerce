import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import {
  createCategory,
  deleteCategory,
  listCategories,
  seedCategories,
  updateCategory,
} from "../services/category.services";
import { isUniqueViolation, isUuid } from "../db/pgErrors";

const UNKNOWN_ID = "00000000-0000-7000-8000-000000000000";

before(setupTestDb);
beforeEach(() => resetTables("categories"));
after(teardownTestDb);

test("seedCategories inserts the four defaults once", async () => {
  await seedCategories();
  await seedCategories();
  const rows = await listCategories();
  assert.deepEqual(
    rows.map((r) => r.slug),
    ["electronics", "fashion", "kitchenware", "decor"],
  );
});

test("seedCategories does nothing when an admin category already exists", async () => {
  await createCategory({ label: "Toys" });
  await seedCategories();
  const rows = await listCategories();
  assert.deepEqual(rows.map((r) => r.slug), ["toys"]);
});

test("listCategories returns the public shape, ordered by order", async () => {
  await createCategory({ label: "Second", order: 2 });
  await createCategory({ label: "First", order: 1 });
  const rows = await listCategories();
  assert.deepEqual(rows.map((r) => r.label), ["First", "Second"]);
  assert.deepEqual(Object.keys(rows[0]).sort(), [
    "iconName",
    "id",
    "label",
    "order",
    "productType",
    "slug",
  ]);
  assert.equal(isUuid(rows[0].id), true);
});

test("createCategory returns null without a label", async () => {
  assert.equal(await createCategory({ label: "   " }), null);
});

test("createCategory returns null when the label slugifies to empty", async () => {
  assert.equal(await createCategory({ label: "Đồ" }), null);
  assert.deepEqual(await listCategories(), []);
});

test("createCategory slugifies the label and fills defaults", async () => {
  const c = await createCategory({ label: "Home Garden" });
  assert.deepEqual(
    { ...c, id: undefined },
    {
      id: undefined,
      label: "Home Garden",
      slug: "home-garden",
      iconName: "ShoppingBag",
      productType: "Home Garden",
      order: 0,
    },
  );
});

test("createCategory rejects a duplicate slug with a unique violation", async () => {
  await createCategory({ label: "Toys" });
  await assert.rejects(createCategory({ label: "toys" }), (e) => isUniqueViolation(e));
});

test("updateCategory returns null for a non-UUID or unknown id", async () => {
  assert.equal(await updateCategory("65f1a2b3c4d5e6f708192a3b", { label: "X" }), null);
  assert.equal(await updateCategory(UNKNOWN_ID, { label: "X" }), null);
});

test("updateCategory returns null for an empty patch", async () => {
  const c = await createCategory({ label: "Toys" });
  assert.equal(await updateCategory(c!.id, {}), null);
});

test("updateCategory renames, reslugs and reorders", async () => {
  const c = await createCategory({ label: "Toys" });
  const u = await updateCategory(c!.id, { label: "Board Games", order: 5 });
  assert.equal(u!.slug, "board-games");
  assert.equal(u!.order, 5);
  assert.equal(u!.productType, "Toys");
});

test("updateCategory rejects renaming onto an existing slug", async () => {
  await createCategory({ label: "Toys" });
  const c = await createCategory({ label: "Games" });
  await assert.rejects(updateCategory(c!.id, { label: "Toys" }), (e) => isUniqueViolation(e));
});

test("deleteCategory reports whether a row was removed", async () => {
  const c = await createCategory({ label: "Toys" });
  assert.equal(await deleteCategory(c!.id), true);
  assert.equal(await deleteCategory(c!.id), false);
  assert.equal(await deleteCategory("not-a-uuid"), false);
});
