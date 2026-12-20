import test from "node:test";
import assert from "node:assert/strict";
import { createDemoCustomerData } from "../lib/customers.ts";
import { applyDemoPaymentEvent } from "../lib/payments.ts";
import { createDemoLicenseStore, ensureDemoOrderLicenses, getLicenseRows, getLicenseStatus, isLicenseStore, issueDesignLicense, maskLicenseKey, renewDesignLicense, revokeDesignLicense, saveLicensePackage, setDefaultLicensePackage, verifyDesignLicense } from "../lib/licenses.ts";

const now = new Date("2026-11-24T12:00:00Z");
const day = 86400000;

test("every valid paid demo order gets one unique customer/design-bound 30-day key", () => {
  const data = createDemoCustomerData(now);
  const store = createDemoLicenseStore(data);
  assert.ok(isLicenseStore(store));
  assert.equal(store.packages[0].validityDays, 30);
  assert.equal(store.keys.length, data.orders.filter((order) => order.status === "Paid").length);
  assert.equal(new Set(store.keys.map((license) => license.key)).size, store.keys.length);
  for (const license of store.keys) {
    assert.match(license.key, /^METUSK-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
    const order = data.orders.find((order) => order.id === license.orderId)!;
    assert.equal(license.customerId, order.customerId);
    assert.equal(license.productId, order.productId);
    assert.equal(Date.parse(license.expiresAt) - Date.parse(license.issuedAt), 30 * day);
    assert.equal(getLicenseStatus(data, license, now).status, "Active");
  }
  const row = getLicenseRows(data, store, now)[0];
  assert.equal(row.customerName, data.customers.find((customer) => customer.id === row.customerId)?.name);
  assert.equal(row.product, data.orders.find((order) => order.id === row.orderId)?.product);
});

test("key verification checks exact UTC expiry and the expected customer and design", () => {
  const data = createDemoCustomerData(now);
  const store = createDemoLicenseStore(data);
  const key = store.keys[0];
  assert.ok(verifyDesignLicense(data, store, ` ${key.key.toLowerCase()} `, key.customerId, key.productId, now).valid);
  assert.ok(!verifyDesignLicense(data, store, key.key, "another-customer", key.productId, now).valid);
  assert.ok(!verifyDesignLicense(data, store, key.key, key.customerId, "another-design", now).valid);
  assert.ok(!verifyDesignLicense(data, store, "missing", key.customerId, key.productId, now).valid);
  assert.ok(verifyDesignLicense(data, store, key.key, key.customerId, key.productId, new Date(Date.parse(key.expiresAt) - 1)).valid);
  assert.ok(!verifyDesignLicense(data, store, key.key, key.customerId, key.productId, new Date(key.expiresAt)).valid);
  assert.equal(getLicenseStatus(data, key, new Date("invalid")).status, "Revoked");
  assert.ok(!maskLicenseKey(key.key).includes(key.key));
  assert.ok(maskLicenseKey(key.key).endsWith(key.key.slice(-4)));
  assert.throws(() => verifyDesignLicense({ ...data, source: "live" }, store, key.key, key.customerId, key.productId, now));
});

test("package edits preserve existing expiry and renewals add the selected package validity", () => {
  const data = createDemoCustomerData(now);
  const store = createDemoLicenseStore(data);
  const before = structuredClone(store);
  const license = store.keys[0];
  const changed = saveLicensePackage(store, { name: "Standard", validityDays: 90, active: true }, store.defaultPackageId);
  assert.equal(changed.keys[0].expiresAt, license.expiresAt);
  assert.equal(changed.keys[0].validityDays, 30);
  const renewed = renewDesignLicense(data, changed, license.id, changed.defaultPackageId, now);
  const updated = renewed.keys.find((item) => item.id === license.id)!;
  assert.equal(Date.parse(updated.expiresAt), Date.parse(license.expiresAt) + 90 * day);
  assert.equal(updated.validityDays, 90);
  assert.equal(updated.history.at(-1)?.type, "renewed");
  const later = new Date(Date.parse(license.expiresAt) + day);
  const expiredRenewal = renewDesignLicense(data, store, license.id, store.defaultPackageId, later).keys.find((item) => item.id === license.id)!;
  assert.equal(Date.parse(expiredRenewal.expiresAt), +later + 30 * day);
  assert.deepEqual(store, before);
  assert.ok(isLicenseStore(renewed));
});

test("capturing a pending payment uses its purchased package, falls back to the default, and refund invalidates its key", () => {
  const data = createDemoCustomerData(now);
  let store = createDemoLicenseStore(data);
  store = saveLicensePackage(store, { name: "Extended", validityDays: 90, active: true });
  const extendedId = store.packages.find((pack) => pack.name === "Extended")!.id;
  assert.equal(setDefaultLicensePackage(store, extendedId).defaultPackageId, extendedId);
  const pending = data.orders.find((order) => order.status === "Pending")!;
  pending.licensePackageId = extendedId;
  const paid = applyDemoPaymentEvent(data, { id: "capture", orderId: pending.id, type: "captured", at: now.toISOString(), reason: "Demo payment" });
  const withKey = ensureDemoOrderLicenses(paid, store, now);
  const license = withKey.keys.find((license) => license.orderId === pending.id)!;
  assert.equal(withKey.keys.length, store.keys.length + 1);
  assert.equal(license.validityDays, 90);
  assert.equal(license.packageId, extendedId);
  const nextPending = paid.orders.find((order) => order.status === "Pending")!;
  const anotherPaid = applyDemoPaymentEvent(paid, { id: "next-capture", orderId: nextPending.id, type: "captured", at: now.toISOString(), reason: "Demo payment" });
  const defaultKey = ensureDemoOrderLicenses(anotherPaid, withKey, now).keys.find((license) => license.orderId === nextPending.id)!;
  assert.equal(defaultKey.packageId, store.defaultPackageId);
  assert.equal(defaultKey.validityDays, 30);
  assert.ok(verifyDesignLicense(paid, withKey, license.key, license.customerId, license.productId, now).valid);
  const refunded = applyDemoPaymentEvent(paid, { id: "refund", orderId: pending.id, type: "refunded", at: now.toISOString(), reason: "Purchase cancellation" });
  assert.equal(getLicenseStatus(refunded, license, now).reason, "Payment refunded");
  assert.ok(!verifyDesignLicense(refunded, withKey, license.key, license.customerId, license.productId, now).valid);
  assert.throws(() => renewDesignLicense(refunded, withKey, license.id, store.defaultPackageId, now));
  assert.throws(() => issueDesignLicense(refunded, withKey, pending.id, store.defaultPackageId, now));
});

test("revoking a key requires a reason, blocks renewal and permits a distinct replacement for its paid order", () => {
  const data = createDemoCustomerData(now);
  const store = createDemoLicenseStore(data);
  const license = store.keys[0];
  assert.throws(() => revokeDesignLicense(data, store, license.id, " ", now));
  const revoked = revokeDesignLicense(data, store, license.id, "Key was shared", now);
  assert.equal(getLicenseStatus(data, revoked.keys[0], now).status, "Revoked");
  assert.throws(() => revokeDesignLicense(data, revoked, license.id, "Again", now));
  assert.throws(() => renewDesignLicense(data, revoked, license.id, store.defaultPackageId, now));
  assert.throws(() => issueDesignLicense(data, store, license.orderId, store.defaultPackageId, now));
  const replacement = issueDesignLicense(data, revoked, license.orderId, store.defaultPackageId, now);
  assert.notEqual(replacement.keys[0].key, license.key);
  assert.ok(isLicenseStore(replacement));
  assert.ok(!verifyDesignLicense(data, replacement, license.key, license.customerId, license.productId, now).valid);
  assert.ok(verifyDesignLicense(data, replacement, replacement.keys[0].key, license.customerId, license.productId, now).valid);
});

test("package validation prevents duplicate names, invalid durations and disabling every package", () => {
  const store = createDemoLicenseStore(createDemoCustomerData(now));
  assert.throws(() => saveLicensePackage(store, { name: "standard", validityDays: 30, active: true }));
  assert.throws(() => saveLicensePackage(store, { name: "Invalid", validityDays: 0, active: true }));
  assert.throws(() => saveLicensePackage(store, { name: "Invalid", validityDays: 1.5, active: true }));
  assert.throws(() => saveLicensePackage(store, { name: "Standard", validityDays: 30, active: false }, store.defaultPackageId));
  const withSecond = saveLicensePackage(store, { name: "Annual", validityDays: 365, active: true });
  const inactive = saveLicensePackage(withSecond, { name: "Standard", validityDays: 30, active: false }, store.defaultPackageId);
  assert.equal(inactive.defaultPackageId, withSecond.packages[1].id);
  assert.throws(() => setDefaultLicensePackage(inactive, store.defaultPackageId));
});

test("restored keys retain their identity and invalid stored records or bindings cannot grant access", () => {
  const data = createDemoCustomerData(now);
  const store = createDemoLicenseStore(data);
  const restored = JSON.parse(JSON.stringify(store));
  assert.ok(isLicenseStore(restored));
  assert.deepEqual(ensureDemoOrderLicenses(data, restored, now), store);
  assert.ok(!isLicenseStore({ ...store, keys: [store.keys[0], store.keys[0]] }));
  assert.ok(!isLicenseStore({ ...store, keys: [{ ...store.keys[0], expiresAt: "invalid" }] }));
  assert.ok(!isLicenseStore({ ...store, keys: [{ ...store.keys[0], key: "weak" }] }));
  assert.ok(!isLicenseStore({ ...store, packages: [] }));
  const altered = { ...store.keys[0], customerId: data.customers.find((customer) => customer.id !== store.keys[0].customerId)!.id };
  assert.equal(getLicenseStatus(data, altered, now).status, "Revoked");
  const pending = data.orders.find((order) => order.status === "Pending")!;
  assert.throws(() => issueDesignLicense(data, store, pending.id, store.defaultPackageId, now));
  assert.throws(() => createDemoLicenseStore({ ...data, source: "live" }));
});
