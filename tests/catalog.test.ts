import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CatalogError, isCatalogSnapshot, catalogSeo, seoSlug } from "../lib/catalog.ts";
import { createCatalogHandlers } from "../lib/catalog-http.ts";
import { previewProductImport } from "../lib/product-import.ts";

let database: DatabaseSync;
let store: CatalogStore;
const admin = { id: "owner-1", role: "admin" };
const product = { name: "Fresh design", category: "Hotfix", price: "799.29", status: "Draft" };
const seo = { title: "Wedding designs | Metusk", description: "Find your next wedding invitation design.", slug: "wedding-invitations", imageAlt: "Floral wedding invitation in blue" };
const origin = "http://127.0.0.1:3000";
const localOrigin = "http://localhost:3000";
const handlers = (user: typeof admin | null = admin) => createCatalogHandlers(() => store, async () => user, [origin, localOrigin]);
function request(body?: unknown, from = origin, extra: Record<string, string> = {}) {
  return new Request(`${origin}/api/admin/products`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Origin: from, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(async () => {
  database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys=ON");
  store = new CatalogStore(database);
  await store.migrate();
});
afterEach(() => database.close());

test("setup is repeatable, starts with an empty real catalogue and persists only category defaults", async () => {
  await store.migrate();
  const snapshot = await store.snapshot();
  assert.equal(snapshot.source, "database");
  assert.equal(snapshot.products.length, 0);
  assert.deepEqual([...snapshot.categories].sort(), ["Beads", "Embroidery", "Hotfix", "Jacquard"]);
  assert.equal(isCatalogSnapshot(snapshot), true);
});

test("products use integer paise, server IDs, server authors and survive reopening the database", async () => {
  const directory = mkdtempSync(join(tmpdir(), "metusk-catalog-"));
  const path = join(directory, "catalog.sqlite");
  let connection = new DatabaseSync(path);
  try {
    let persistent = new CatalogStore(connection);
    await persistent.migrate();
    await persistent.create([{ ...product, price: "0.29", seo, id: "forged", sales: 999, created_by: "forged", version: 99 }], admin.id);
    const saved = (await persistent.snapshot()).products[0];
    assert.match(saved.id, /^MT-[a-f\d-]{36}$/);
    assert.equal(saved.price, 0.29);
    assert.equal(saved.sales, 0);
    assert.equal(saved.version, 1);
    assert.deepEqual(saved.seo, seo);
    assert.equal(connection.prepare("SELECT price_paise FROM metusk_catalog_product").get()!.price_paise, 29);
    assert.equal(connection.prepare("SELECT created_by FROM metusk_catalog_product").get()!.created_by, admin.id);
    connection.close();
    connection = new DatabaseSync(path);
    persistent = new CatalogStore(connection);
    assert.deepEqual((await persistent.snapshot()).products[0], saved);
  } finally { connection.close(); rmSync(directory, { recursive: true }); }
});

test("SEO defaults use readable unique slugs and ordinary edits preserve saved SEO", async () => {
  await store.create([{ ...product, name: "Royal & Blue" }, { ...product, name: "Royal Blue" }], admin.id);
  const snapshot = await store.snapshot();
  assert.deepEqual(snapshot.products.map(row => row.seo!.slug).sort(), ["royal-blue", "royal-blue-2"]);
  const saved = snapshot.products[0];
  await store.update(saved.id, { ...saved, seo, version: saved.version }, admin.id);
  await store.update(saved.id, { ...product, name: saved.name, price: "20", version: saved.version + 1 }, admin.id);
  assert.deepEqual((await store.snapshot()).products.find(row => row.id === saved.id)!.seo, seo);
  assert.equal(isCatalogSnapshot(await store.snapshot()), true);
  assert.equal(seoSlug("  शादी का डिज़ाइन!  "), "शादी-का-डिज़ाइन");
  assert.equal(seoSlug("❤️ Floral design"), "floral-design");
  assert.equal(seoSlug("🌸"), "design");
  assert.equal(catalogSeo({ description: "First line\nSecond line" }, "Design").description, "First line Second line");
  await store.create([{ ...product, name: "Floral  design\ncollection" }], admin.id);
  assert.equal(isCatalogSnapshot(await store.snapshot()), true);
});

test("invalid SEO and duplicate slugs cannot partially change product data", async () => {
  for (const invalid of [null, [], { title: 1 }, { title: "x".repeat(71) }, { description: "x".repeat(321) }, { imageAlt: "x".repeat(201) }, { slug: "x".repeat(121) }, { slug: "../private" }, { slug: "UPPERCASE" }, { slug: "a--b" }, { title: "bad\u0000title" }]) {
    assert.equal((await handlers().create(request({ ...product, seo: invalid }))).status, 400);
  }
  await store.create([{ ...product, seo }, { ...product, name: "Second" }], admin.id);
  const before = await store.snapshot(), second = before.products.find(row => row.name === "Second")!;
  await assert.rejects(store.update(second.id, { ...product, name: "Changed", version: second.version, seo }, admin.id), (error: CatalogError) => error.status === 409);
  assert.deepEqual(await store.snapshot(), before);
  const tampered = { ...before, products: [{ ...before.products[0], seo: { ...seo, slug: "../invalid" } }] };
  assert.equal(isCatalogSnapshot(tampered), false);
});

test("category SEO saves through the protected API and rejects stale or duplicate edits", async () => {
  assert.equal((await handlers().addCategory(request({ name: "Wedding", seo }))).status, 201);
  const before = await store.snapshot(), saved = before.categorySeo.Wedding;
  assert.deepEqual(saved, { ...seo, version: 1 });
  assert.equal((await handlers(null).updateCategorySeo(request({ name: "Wedding", seo, version: 1 }))).status, 401);
  assert.equal((await handlers({ id: "seller", role: "seller" }).updateCategorySeo(request({ name: "Wedding", seo, version: 1 }))).status, 403);
  assert.equal((await handlers().updateCategorySeo(request({ name: "Wedding", seo, version: 1 }, "https://attacker.example"))).status, 403);
  const changed = { ...seo, title: "Updated wedding designs" };
  assert.equal((await handlers().updateCategorySeo(request({ name: "Wedding", seo: changed, version: 1 }))).status, 200);
  assert.equal((await handlers().updateCategorySeo(request({ name: "Wedding", seo, version: 1 }))).status, 409);
  assert.equal((await handlers().updateCategorySeo(request({ name: "Hotfix", seo, version: 1 }))).status, 409);
  assert.equal((await handlers().updateCategorySeo(request({ name: "Wedding", seo: null, version: 2 }))).status, 400);
  assert.deepEqual((await store.snapshot()).categorySeo.Wedding, { ...changed, version: 2 });
  assert.equal(isCatalogSnapshot(await store.snapshot()), true);
});

test("SEO migration preserves old products and repeat setup preserves customized metadata", async () => {
  await store.create([product], admin.id);
  const original = (await store.snapshot()).products[0];
  database.exec("DROP TABLE metusk_catalog_seo");
  await store.migrate();
  const migrated = await store.snapshot();
  assert.equal(migrated.products[0].id, original.id);
  assert.equal(migrated.products[0].price, original.price);
  assert.equal(migrated.products[0].seo!.slug, "fresh-design");
  await store.update(original.id, { ...product, seo, version: original.version }, admin.id);
  const customized = await store.snapshot();
  await store.migrate();
  assert.deepEqual(await store.snapshot(), customized);
});

test("server validation rejects malformed money, names, statuses and categories without saving anything", async () => {
  for (const price of ["", "NaN", "Infinity", "1e3", "0x10", "1.001", "-1", "1000000.01", null, true]) {
    await assert.rejects(store.create([{ ...product, price }], admin.id), CatalogError);
  }
  for (const input of [null, [], {}, { ...product, name: " " }, { ...product, name: "x".repeat(101) }, { ...product, name: "a\u0000b" }, { ...product, category: "missing" }, { ...product, status: "admin" }]) {
    await assert.rejects(store.create([input], admin.id), CatalogError);
  }
  assert.equal((await store.snapshot()).products.length, 0);
  await store.create([{ ...product, price: 0 }, { ...product, name: "Maximum", price: "1000000.00" }], admin.id);
  assert.deepEqual((await store.snapshot()).products.map((item) => item.price).sort((a, b) => a - b), [0, 1000000]);
});

test("custom categories persist, normalize lookup and work in the existing CSV preview", async () => {
  await store.addCategory(" Digital Prints ");
  await assert.rejects(store.addCategory("digital prints"), (error: CatalogError) => error.status === 409);
  const categories = await store.categories();
  const rows = previewProductImport("name,category,price,status\nCustom,digital prints,1.25,Published", [], categories);
  assert.equal(rows[0].errors.length, 0);
  await store.create(rows.map((row) => row.product), admin.id);
  const snapshot = await store.snapshot();
  assert.equal(snapshot.products[0].category, "Digital Prints");
  assert.equal(isCatalogSnapshot(snapshot), true);
  await assert.rejects(store.addCategory("x".repeat(81)), CatalogError);
  await assert.rejects(store.addCategory(" "), CatalogError);
  await assert.rejects(store.addCategory("All"), /reserved/);
});

test("bulk imports are atomic and reject duplicates, concurrent retries and oversized batches", async () => {
  await store.create([product], admin.id);
  await assert.rejects(store.create([{ ...product, name: "Would be partial" }, { ...product, name: " fresh DESIGN " }], admin.id), (error: CatalogError) => error.status === 409);
  assert.equal((await store.snapshot()).products.length, 1);
  const results = await Promise.allSettled([store.create([{ ...product, name: "Concurrent" }], admin.id), store.create([{ ...product, name: "Concurrent" }], admin.id)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await store.snapshot()).products.length, 2);
  await assert.rejects(store.create([], admin.id), CatalogError);
  await assert.rejects(store.create(Array.from({ length: 501 }, (_, i) => ({ ...product, name: `Item ${i}` })), admin.id), CatalogError);
  await store.create(Array.from({ length: 500 }, (_, i) => ({ ...product, name: `Item ${i}` })), admin.id);
  assert.equal((await store.snapshot()).products.length, 502);
});

test("a stale edit cannot overwrite another administrator's changes", async () => {
  await store.create([product], admin.id);
  const saved = (await store.snapshot()).products[0];
  const results = await Promise.allSettled([
    store.update(saved.id, { ...product, name: "First editor", version: saved.version }, "admin-2"),
    store.update(saved.id, { ...product, name: "Second editor", version: saved.version }, "admin-3"),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.equal(rejected.reason.status, 409);
  const updated = (await store.snapshot()).products[0];
  assert.equal(updated.name, "First editor");
  assert.equal(updated.version, 2);
  assert.equal(database.prepare("SELECT updated_by FROM metusk_catalog_product").get()!.updated_by, "admin-2");
  await assert.rejects(store.update(saved.id, product, admin.id), CatalogError);
  await assert.rejects(store.update("missing", { ...product, version: 1 }, admin.id), (error: CatalogError) => error.status === 404);
});

test("catalogue reads and writes require a server-verified administrator", async () => {
  for (const user of [null, { id: "pending", role: "pending" }, { id: "seller", role: "seller" }]) {
    const expected = user ? 403 : 401;
    const api = handlers(user);
    assert.equal((await api.list(request())).status, expected);
    assert.equal((await api.categories(request())).status, expected);
    assert.equal((await api.create(request(product))).status, expected);
    assert.equal((await api.addCategory(request({ name: "Forbidden" }))).status, expected);
    assert.equal((await api.update(request({ ...product, version: 1 }), "missing")).status, expected);
    assert.equal((await api.import(request({ products: [product] }))).status, expected);
  }
  const response = await handlers().list(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(isCatalogSnapshot(await response.json()), true);
});

test("mutation origin checks reject cross-site requests and accept both local aliases", async () => {
  for (const from of ["https://attacker.example", "null", "", "http://localhost:3001"]) {
    assert.equal((await handlers().create(request(product, from))).status, 403);
  }
  assert.equal((await handlers().create(request(product, origin, { "Sec-Fetch-Site": "cross-site" }))).status, 403);
  assert.equal((await handlers().create(request(product, localOrigin))).status, 201);
  const category = await handlers().addCategory(request({ name: "Secure category" }, origin));
  assert.equal(category.status, 201);
  assert.equal(isCatalogSnapshot(await category.json()), true);
  const saved = (await store.snapshot()).products[0];
  assert.equal((await handlers().update(request({ ...product, price: "9.99", version: saved.version }, localOrigin), saved.id)).status, 200);
  assert.equal((await handlers().import(request({ products: [{ ...product, name: "Batch" }] }, localOrigin))).status, 201);
});

test("JSON requests are bounded and malformed bodies do not change the catalogue", async () => {
  const api = handlers();
  assert.equal((await api.create(request(product, origin, { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await api.create(new Request(`${origin}/api/admin/products`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{" }))).status, 400);
  assert.equal((await api.create(request(product, origin, { "Content-Length": String(1024 * 1024 + 1) }))).status, 413);
  assert.equal((await api.create(request({ ...product, extra: "x".repeat(1024 * 1024) }))).status, 413);
  assert.equal((await api.import(request({ products: [{ ...product, name: "Valid" }, { ...product, price: -1 }] }))).status, 400);
  assert.equal((await store.snapshot()).products.length, 0);
});

test("response validation rejects malformed records, duplicate IDs and browser-demo snapshots", async () => {
  await store.create([product], admin.id);
  const snapshot = await store.snapshot();
  assert.equal(isCatalogSnapshot(snapshot), true);
  assert.equal(isCatalogSnapshot({ ...snapshot, source: "demo" }), false);
  assert.equal(isCatalogSnapshot({ ...snapshot, products: [...snapshot.products, ...snapshot.products] }), false);
  for (const change of [{ price: -1 }, { version: 0 }, { category: "missing" }, { status: "unknown" }, { createdAt: "invalid" }, { color: "url(javascript:bad)" }]) {
    assert.equal(isCatalogSnapshot({ ...snapshot, products: [{ ...snapshot.products[0], ...change }] }), false);
  }
});

const collection = { name: "New arrivals", title: "Discover our new arrivals", subtitle: "Fresh for the season", description: "Our latest styles.", block: "homepage-new-arrivals", link: "/collections/new-arrivals", status: "Published", rank: 2, productIds: [] as string[] };

test("website collections save their section fields and product memberships without changing products", async () => {
  await store.create([product], admin.id);
  const before = await store.snapshot(), productId = before.products[0].id;
  const image = await store.addImage("stored-image");
  const response = await handlers().createCollection(request({ ...collection, image: image.url, imageAlt: "New season collection", productIds: [productId], id: "forged", version: 99 }));
  assert.equal(response.status, 201);
  const saved = (await response.json()).collections[0];
  assert.match(saved.id, /^COL-[a-f\d-]{36}$/);
  assert.equal(saved.version, 1);
  assert.equal(saved.slug, "new-arrivals");
  for (const [key, value] of Object.entries(collection)) if (key !== "productIds") assert.deepEqual(saved[key], value);
  assert.equal(saved.image, image.url);
  assert.deepEqual(saved.productIds, [productId]);
  await store.saveCollection({ name: "Best sellers", productIds: [productId] }, admin.id);
  await store.migrate();
  const persisted = await new CatalogStore(database).collections();
  assert.deepEqual(persisted.map(row => row.name), ["Best sellers", "New arrivals"]);
  assert.equal(persisted[0].status, "Draft");
  assert.equal(persisted[0].title, "Best sellers");
  assert.deepEqual(persisted[0].productIds, [productId]);
  assert.deepEqual(persisted[1], saved);
  assert.deepEqual(await store.snapshot(), before);
  assert.equal(database.prepare("SELECT created_by FROM neha_collection WHERE id=?").get(saved.id)!.created_by, admin.id);
});

test("collection edits replace membership atomically and reject stale versions or duplicate names and slugs", async () => {
  await store.create([product], admin.id);
  await store.saveCollection({ ...collection, productIds: [(await store.snapshot()).products[0].id] }, admin.id);
  const saved = (await store.collections())[0];
  const response = await handlers().updateCollection(request({ ...saved, title: "Updated title", status: "Draft", productIds: [] }));
  assert.equal(response.status, 200);
  const updated = (await store.collections())[0];
  assert.equal(updated.version, 2);
  assert.equal(updated.title, "Updated title");
  assert.equal(updated.status, "Draft");
  assert.deepEqual(updated.productIds, []);
  assert.equal((await handlers().updateCollection(request(saved))).status, 409);
  assert.equal((await handlers().updateCollection(request({ ...updated, id: "missing" }))).status, 409);
  assert.equal((await handlers().updateCollection(request({ ...updated, version: "2" }))).status, 400);
  assert.equal((await handlers().createCollection(request({ ...collection, name: "new ARRIVALS" }))).status, 409);
  assert.equal((await handlers().createCollection(request({ ...collection, name: "Another name", slug: saved.slug }))).status, 409);
  assert.deepEqual(await store.collections(), [updated]);
});

test("collection validation rejects unsafe links, invalid fields, missing products and images without partial saves", async () => {
  for (const change of [
    { name: " " }, { name: "x".repeat(101) }, { title: "x".repeat(151) }, { subtitle: null }, { description: "x".repeat(5001) }, { block: "bad\u0000block" },
    { status: "Unknown" }, { status: null }, { rank: -1 }, { rank: 1.5 }, { rank: "1" }, { rank: null },
    { slug: "../private" }, { slug: "UPPERCASE" }, { link: "javascript:alert(1)" }, { link: "//attacker.example" }, { link: "/\\attacker.example" }, { link: "https://user:pass@example.com" }, { link: "https://" },
    { image: "https://example.com/image.jpg" }, { image: "/api/store/images/00000000-0000-0000-0000-000000000000" },
    { productIds: ["missing"] }, { productIds: ["same", "same"] }, { productIds: "not-an-array" }, { productIds: [null] }, { productIds: Array(5001).fill("id") },
  ]) assert.equal((await handlers().createCollection(request({ ...collection, ...change }))).status, 400, JSON.stringify(change));
  assert.deepEqual(await store.collections(), []);
  for (const link of ["", "/products", "https://example.com/collections/new-arrivals"]) {
    assert.equal((await handlers().createCollection(request({ ...collection, name: `Collection ${link || "empty"}`, link }))).status, 201);
  }
});

test("collection endpoints enforce administrator access, mutation origins and bounded JSON", async () => {
  for (const user of [null, { id: "pending", role: "pending" }, { id: "seller", role: "seller" }]) {
    const api = handlers(user), expected = user ? 403 : 401;
    assert.equal((await api.collections(request())).status, expected);
    assert.equal((await api.createCollection(request(collection))).status, expected);
    assert.equal((await api.updateCollection(request(collection))).status, expected);
  }
  const api = handlers();
  assert.equal((await api.createCollection(request(collection, "https://attacker.example"))).status, 403);
  assert.equal((await api.updateCollection(request(collection, origin, { "Sec-Fetch-Site": "cross-site" }))).status, 403);
  assert.equal((await api.createCollection(request(collection, origin, { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await api.createCollection(request(collection, origin, { "Content-Length": String(1024 * 1024 + 1) }))).status, 413);
  assert.equal((await api.createCollection(new Request(origin, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{" }))).status, 400);
  assert.equal((await api.updateCollection(request(collection))).status, 400);
  const response = await api.collections(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { collections: [] });
});
