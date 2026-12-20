import type { CustomerData } from "./customers.ts";

export type LicensePackage = { id: string; name: string; validityDays: number; active: boolean };
export type DesignLicense = {
  id: string; key: string; orderId: string; customerId: string; productId: string; packageId: string;
  validityDays: number; issuedAt: string; expiresAt: string; revokedAt: string | null; revokeReason: string;
  history: { type: "issued" | "renewed" | "revoked"; at: string; detail: string }[];
};
export type LicenseStore = { source: "demo" | "live"; defaultPackageId: string; packages: LicensePackage[]; keys: DesignLicense[] };
export type LicenseStatus = "Active" | "Expired" | "Revoked";
export type LicenseRow = DesignLicense & { customerName: string; email: string; product: string; packageName: string; status: LicenseStatus; statusReason: string };
const day = 86400000;
const validDate = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
const text = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const keyPattern = /^METUSK-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/;

export function isLicenseStore(value: unknown): value is LicenseStore {
  if (!value || typeof value !== "object") return false;
  const store = value as LicenseStore;
  return ["demo", "live"].includes(store.source) && Array.isArray(store.packages) && store.packages.length > 0 && store.packages.every((pack) =>
    pack && text(pack.id, 100) && text(pack.name, 60) && Number.isInteger(pack.validityDays) && pack.validityDays >= 1 && pack.validityDays <= 3650 && typeof pack.active === "boolean") &&
    new Set(store.packages.map((pack) => pack.id)).size === store.packages.length &&
    new Set(store.packages.map((pack) => pack.name.toLowerCase())).size === store.packages.length &&
    store.packages.some((pack) => pack.id === store.defaultPackageId && pack.active) && Array.isArray(store.keys) && store.keys.every((license) =>
      license && text(license.id, 100) && typeof license.key === "string" && (keyPattern.test(license.key) || store.source === "live" && /^METUSK-••••-••••-[A-F0-9]{4}$/.test(license.key)) &&
      [license.orderId, license.customerId, license.productId].every((id) => text(id, 100)) && store.packages.some((pack) => pack.id === license.packageId) &&
      Number.isInteger(license.validityDays) && license.validityDays >= 1 && license.validityDays <= 3650 &&
      validDate(license.issuedAt) && validDate(license.expiresAt) && Date.parse(license.expiresAt) > Date.parse(license.issuedAt) &&
      (license.revokedAt === null || validDate(license.revokedAt)) && typeof license.revokeReason === "string" && license.revokeReason.length <= 300 &&
      (!license.revokedAt || license.revokeReason.trim().length >= 3) && Array.isArray(license.history) && license.history.every((event) =>
        event && ["issued", "renewed", "revoked"].includes(event.type) && validDate(event.at) && text(event.detail, 500))) &&
    new Set(store.keys.map((license) => license.id)).size === store.keys.length && (store.source === "live" || new Set(store.keys.map((license) => license.key)).size === store.keys.length) &&
    new Set(store.keys.filter((license) => !license.revokedAt).map((license) => license.orderId)).size === store.keys.filter((license) => !license.revokedAt).length;
}

function requireDemo(data: CustomerData) {
  if (data.source !== "demo") throw new Error("Live licences must be issued and verified by your server.");
}

function makeKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `METUSK-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase().match(/.{4}/g)!.join("-")}`;
}

function eligibleOrders(data: CustomerData) {
  return data.orders.filter((order) => order.status === "Paid" && order.amount > 0 && Number.isSafeInteger(Math.round(order.amount * 100)) &&
    Number.isFinite(Date.parse(order.date)) && Date.parse(order.date) <= Date.parse(data.asOf) && data.customers.some((customer) => customer.id === order.customerId));
}

export function issueDesignLicense(data: CustomerData, store: LicenseStore, orderId: string, packageId: string, now = new Date()): LicenseStore {
  requireDemo(data);
  const order = data.orders.find((order) => order.id === orderId);
  const pack = store.packages.find((pack) => pack.id === packageId && pack.active);
  if (!order || order.status !== "Paid" || !data.customers.some((customer) => customer.id === order.customerId)) throw new Error("A paid order with a valid customer is required.");
  if (!Number.isFinite(+now) || !Number.isFinite(Date.parse(order.date)) || Date.parse(order.date) > +now || order.amount <= 0 || !Number.isSafeInteger(Math.round(order.amount * 100))) throw new Error("The order amount or issue date is invalid.");
  if (!pack) throw new Error("Select an active licence package.");
  if (store.keys.some((license) => license.orderId === orderId && !license.revokedAt)) throw new Error("This order already has a licence. Renew it or revoke it before generating a replacement.");
  const key = makeKey();
  if (store.keys.some((license) => license.key === key)) throw new Error("Key generation failed. Please try again.");
  const license: DesignLicense = {
    id: `LIC-${crypto.randomUUID()}`, key, orderId, customerId: order.customerId, productId: order.productId, packageId,
    validityDays: pack.validityDays, issuedAt: now.toISOString(), expiresAt: new Date(+now + pack.validityDays * day).toISOString(),
    revokedAt: null, revokeReason: "", history: [{ type: "issued", at: now.toISOString(), detail: `${pack.name} · ${pack.validityDays} days` }],
  };
  const next = { ...store, keys: [license, ...store.keys] };
  if (!isLicenseStore(next)) throw new Error("The licence could not be created. Check the package configuration.");
  return next;
}

export function createDemoLicenseStore(data: CustomerData): LicenseStore {
  requireDemo(data);
  let store: LicenseStore = { source: "demo", defaultPackageId: "standard-30", packages: [{ id: "standard-30", name: "Standard", validityDays: 30, active: true }], keys: [] };
  for (const order of eligibleOrders(data)) store = issueDesignLicense(data, store, order.id, order.licensePackageId ?? store.defaultPackageId, new Date(order.date));
  return store;
}

export function ensureDemoOrderLicenses(data: CustomerData, store: LicenseStore, now = new Date()): LicenseStore {
  requireDemo(data);
  let next = store;
  for (const order of eligibleOrders(data)) if (!next.keys.some((license) => license.orderId === order.id)) next = issueDesignLicense(data, next, order.id, order.licensePackageId ?? next.defaultPackageId, now);
  return next;
}

export function getLicenseStatus(data: CustomerData, license: DesignLicense, now: Date): { status: LicenseStatus; reason: string } {
  if (!Number.isFinite(+now) || !validDate(license.issuedAt) || !validDate(license.expiresAt)) return { status: "Revoked", reason: "Invalid licence date" };
  const order = data.orders.find((order) => order.id === license.orderId);
  if (!order || order.status !== "Paid" || order.customerId !== license.customerId || order.productId !== license.productId || !data.customers.some((customer) => customer.id === license.customerId)) return { status: "Revoked", reason: order?.status === "Refunded" ? "Payment refunded" : "Paid order or customer is no longer valid" };
  if (license.revokedAt) return { status: "Revoked", reason: license.revokeReason };
  if (Date.parse(license.issuedAt) > +now || Date.parse(license.expiresAt) <= +now) return { status: "Expired", reason: "Licence validity has ended" };
  return { status: "Active", reason: "Licence is valid" };
}

export function getLicenseRows(data: CustomerData, store: LicenseStore, now: Date): LicenseRow[] {
  return store.keys.map((license) => {
    const order = data.orders.find((order) => order.id === license.orderId);
    const customer = data.customers.find((customer) => customer.id === license.customerId);
    const status = getLicenseStatus(data, license, now);
    return { ...license, customerName: customer?.name ?? "Unknown customer", email: customer?.email ?? "", product: order?.product ?? "Unknown design", packageName: store.packages.find((pack) => pack.id === license.packageId)?.name ?? "Unknown package", status: status.status, statusReason: status.reason };
  });
}

export function renewDesignLicense(data: CustomerData, store: LicenseStore, id: string, packageId: string, now = new Date()): LicenseStore {
  requireDemo(data);
  const license = store.keys.find((license) => license.id === id);
  const pack = store.packages.find((pack) => pack.id === packageId && pack.active);
  if (!license || getLicenseStatus(data, license, now).status === "Revoked") throw new Error("A revoked or refunded licence cannot be renewed. Issue a replacement for a valid paid order.");
  if (!pack || !Number.isFinite(+now)) throw new Error("Choose an active package and a valid renewal date.");
  return { ...store, keys: store.keys.map((item) => item.id === id ? { ...item, packageId, validityDays: pack.validityDays, expiresAt: new Date(Math.max(Date.parse(item.expiresAt), +now) + pack.validityDays * day).toISOString(), history: [...item.history, { type: "renewed", at: now.toISOString(), detail: `${pack.name} · extended by ${pack.validityDays} days` }] } : item) };
}

export function revokeDesignLicense(data: CustomerData, store: LicenseStore, id: string, reason: string, now = new Date()): LicenseStore {
  requireDemo(data);
  const license = store.keys.find((license) => license.id === id);
  if (!license || getLicenseStatus(data, license, now).status === "Revoked") throw new Error("This licence is already revoked or cannot be found.");
  const trimmed = reason.trim();
  if (trimmed.length < 3 || trimmed.length > 300 || !Number.isFinite(+now)) throw new Error("Enter a revoke reason of 3–300 characters.");
  return { ...store, keys: store.keys.map((item) => item.id === id ? { ...item, revokedAt: now.toISOString(), revokeReason: trimmed, history: [...item.history, { type: "revoked", at: now.toISOString(), detail: trimmed }] } : item) };
}

export function saveLicensePackage(store: LicenseStore, input: Omit<LicensePackage, "id">, id?: string): LicenseStore {
  if (id && !store.packages.some((pack) => pack.id === id)) throw new Error("Package not found.");
  const pack = { ...input, name: input.name.trim(), id: id ?? `PKG-${crypto.randomUUID()}` };
  const packages = id ? store.packages.map((item) => item.id === id ? pack : item) : [...store.packages, pack];
  const defaultPackageId = packages.some((item) => item.id === store.defaultPackageId && item.active) ? store.defaultPackageId : packages.find((item) => item.active)?.id ?? "";
  const next = { ...store, packages, defaultPackageId };
  if (!isLicenseStore(next)) throw new Error("Use a unique package name (1–60 characters), 1–3650 days, and keep at least one package active.");
  return next;
}

export function setDefaultLicensePackage(store: LicenseStore, id: string): LicenseStore {
  if (!store.packages.some((pack) => pack.id === id && pack.active)) throw new Error("The default package must be active.");
  return { ...store, defaultPackageId: id };
}

export function verifyDesignLicense(data: CustomerData, store: LicenseStore, key: string, customerId: string, productId: string, now = new Date()) {
  requireDemo(data);
  const license = store.keys.find((license) => license.key === key.trim().toUpperCase());
  if (!license || license.customerId !== customerId || license.productId !== productId) return { valid: false, reason: "Invalid key for the selected customer or design.", expiresAt: null };
  const state = getLicenseStatus(data, license, now);
  return { valid: state.status === "Active", reason: state.reason, expiresAt: license.expiresAt };
}

export function maskLicenseKey(key: string) { return `METUSK-••••-••••-${key.slice(-4)}`; }
