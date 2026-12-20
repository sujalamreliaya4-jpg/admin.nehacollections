import test from "node:test";
import assert from "node:assert/strict";
import { adminDemoMode, restoreAdminDemo, saveDemoCatalog } from "../lib/admin-demo.ts";
import { createDemoCustomer } from "../lib/customers.ts";
import { createDemoPaymentService } from "../lib/payment-service.ts";
import { applyDemoPaymentEvent } from "../lib/payments.ts";
import type { PaymentEvent } from "../lib/payments.ts";
import { ensureDemoOrderLicenses, getLicenseStatus } from "../lib/licenses.ts";
import { getDemoAnalytics } from "../lib/demo-analytics.ts";

const now = new Date("2026-11-30T12:00:00Z");

test("admin preview restores the original fixtures, not empty backend records", () => {
  const demo = restoreAdminDemo({}, now);
  assert.equal(adminDemoMode, false); assert.equal(demo.products.length, 8); assert.equal(demo.customers.customers.length, 16);
  assert.equal(demo.customers.orders.length, 24); assert.equal(demo.customers.source, "demo"); assert.equal(demo.licenses.source, "demo"); assert.ok(demo.licenses.keys.length > 0);
  const analytics = getDemoAnalytics("month", now);
  assert.equal(analytics.source, "demo"); assert.equal(analytics.summary.capturedPaise, 12531800);
  assert.deepEqual(analytics.categorySales?.map(row => row.sales), [1225, 965, 830, 532]);
  for (const period of ["week", "month", "quarter", "year"] as const) assert.ok(getDemoAnalytics(period, now).timeline.every(row => Number.isFinite(row.capturedPaise)));
});

test("demo catalogue edits, imports and custom categories survive restoration without mutating fixtures", () => {
  const demo = restoreAdminDemo({}, now), original = structuredClone(demo.products);
  const category = saveDemoCatalog(demo.products, demo.categories, "/api/admin/categories", { name: "Custom" }, now);
  const imported = saveDemoCatalog(category.products, category.categories, "/api/admin/products/import", { products: [{ name: "Preview Design", category: "Custom", price: "12.34", status: "Draft" }] }, now);
  const product = imported.products[0];
  const edited = saveDemoCatalog(imported.products, imported.categories, `/api/admin/products/${product.id}`, { ...product, price: "29.99" }, now);
  const customer = createDemoCustomer({ name: "Preview Buyer", email: "preview@example.test", country: "India" }, demo.customers.customers, now);
  const saved = { ...edited, createdCustomers: [customer], demoAsOf: demo.seededAt, licenseStore: demo.licenses };
  const restored = restoreAdminDemo(saved, new Date(+now + 86400000));
  assert.equal(restored.products.find(row => row.id === product.id)?.price, 29.99); assert.equal(restored.customers.customers.at(-1)?.id, customer.id);
  assert.equal(restored.customers.orders[0].date, demo.customers.orders[0].date); assert.deepEqual(demo.products, original);
  assert.throws(() => saveDemoCatalog(edited.products, edited.categories, `/api/admin/products/${product.id}`, product), /Reload/);
  assert.throws(() => saveDemoCatalog(edited.products, edited.categories, "/api/admin/products/import", { products: [{ ...product, price: -1 }] }), /Price/);
});

test("demo captures/refunds use no network, persist across reload and invalidate only demo licences", async () => {
  const demo = restoreAdminDemo({}, now), history: PaymentEvent[] = [];
  let customers = demo.customers, licenses = demo.licenses;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Preview must not call a payment API."); };
  try {
    const service = createDemoPaymentService(customers, history, event => {
      history.push(event); customers = applyDemoPaymentEvent(customers, event); licenses = ensureDemoOrderLicenses(customers, licenses);
    });
    const pending = (await service.load()).records.find(row => row.status === "pending")!;
    assert.equal((await service.capture(pending.id)).status, "paid");
    const license = licenses.keys.find(key => key.orderId === pending.orderId)!; assert.ok(license);
    assert.equal((await service.refund(pending.id, "Preview refund only")).status, "refunded");
    const restored = restoreAdminDemo({ demoAsOf: demo.seededAt, paymentEvents: history, licenseStore: licenses }, new Date());
    assert.equal(restored.customers.orders.find(row => row.id === pending.orderId)?.status, "Refunded");
    assert.equal(getLicenseStatus(restored.customers, license, new Date()).status, "Revoked");
    assert.equal(demo.customers.orders.find(row => row.id === pending.orderId)?.status, "Pending");
  } finally { globalThis.fetch = realFetch; }
});

test("invalid saved demo data and live licence keys are rejected without changing saved objects", () => {
  const demo = restoreAdminDemo({}, now), saved = { products: [{ ...demo.products[0], price: -1 }] }, copy = structuredClone(saved);
  assert.throws(() => restoreAdminDemo(saved, now), /Price/); assert.deepEqual(saved, copy);
  assert.throws(() => restoreAdminDemo({ products: [{ ...demo.products[0], id: undefined }] }, now), /product is invalid/);
  assert.throws(() => restoreAdminDemo({ licenseStore: { ...demo.licenses, source: "live" } }, now), /Live keys/);
  assert.throws(() => restoreAdminDemo({ createdCustomers: [{}] }, now), /customers/);
});

test("product and category SEO persist through preview saves, imports and browser restoration", () => {
  const demo = restoreAdminDemo({}, now), product = demo.products[0];
  const seo = { title: "Wedding invitation designs", description: "Editable floral wedding invitations.", slug: "wedding-invitation-designs", imageAlt: "Floral invitation design" };
  const edited = saveDemoCatalog(demo.products, demo.categories, `/api/admin/products/${product.id}`, { ...product, seo }, now, demo.categorySeo);
  const category = saveDemoCatalog(edited.products, edited.categories, "/api/admin/categories", { name: "Hotfix", seo, version: edited.categorySeo.Hotfix.version }, now, edited.categorySeo);
  const imported = saveDemoCatalog(category.products, category.categories, "/api/admin/products/import", { products: [{ name: "New design", category: "Hotfix", price: 10, status: "Draft" }] }, now, category.categorySeo);
  const restored = restoreAdminDemo(JSON.parse(JSON.stringify({ ...imported, demoAsOf: demo.seededAt })), now);
  assert.deepEqual(restored.products.find(row => row.id === product.id)!.seo, seo);
  assert.deepEqual(restored.categorySeo.Hotfix, { ...seo, version: 2 });
  assert.throws(() => saveDemoCatalog(restored.products, restored.categories, "/api/admin/categories", { name: "Hotfix", seo, version: 1 }, now, restored.categorySeo), /Reload/);
  assert.throws(() => saveDemoCatalog(restored.products, restored.categories, "/api/admin/products", { ...product, name: "Duplicate URL", seo }, now, restored.categorySeo), /slug is already used/);
  assert.throws(() => restoreAdminDemo({ ...imported, categorySeo: { ...imported.categorySeo, Hotfix: { ...seo, version: 0 } } }, now), /category SEO/);
});
