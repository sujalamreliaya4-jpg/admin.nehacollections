import { categories, initialProducts } from "./data.ts";
import type { Product } from "./data.ts";
import { catalogInput, catalogName, catalogSeo, assignCatalogSeo, restoreCategorySeo } from "./catalog.ts";
import type { CatalogProduct, CategorySeo } from "./catalog.ts";
import { createDemoCustomerData, isCreatedCustomer } from "./customers.ts";
import { createDemoLicenseStore, ensureDemoOrderLicenses, isLicenseStore } from "./licenses.ts";
import type { LicenseStore } from "./licenses.ts";
import { isPaymentEvents, restoreDemoPaymentEvents } from "./payments.ts";
import type { PaymentEvent } from "./payments.ts";

// Physical retail uses the persisted catalogue and customer orders.
export const adminDemoMode = false;
export const adminPreviewKey = "metusk-admin-preview-v1";

export function demoCatalog(products: unknown = initialProducts, names: unknown = categories, now = new Date()) {
  if (!Array.isArray(names) || !names.length || names.some(name => typeof name !== "string" || !name.trim() || name.length > 80) || new Set(names.map(name => name.toLowerCase())).size !== names.length) throw new Error("Saved demo categories are invalid.");
  if (!Array.isArray(products)) throw new Error("Saved demo products are invalid.");
  const used = new Set<string>();
  const rows: CatalogProduct[] = products.map((value, index) => {
    if (!value || typeof value !== "object") throw new Error("Saved demo product is invalid.");
    const product = value as Product & Partial<CatalogProduct>;
    const input = catalogInput(product, names);
    if (typeof product.id !== "string" || !/^[\w-]{1,100}$/.test(product.id) || !Number.isSafeInteger(product.sales) || product.sales < 0 || typeof product.color !== "string") throw new Error("Saved demo product is invalid.");
    const date = new Date(+now - index * 86400000).toISOString();
    return { ...product, name: input.name, category: input.category, price: input.pricePaise / 100, seo: assignCatalogSeo(input.seo, input.name, used), version: Number.isSafeInteger(product.version) && product.version! > 0 ? product.version! : 1, createdAt: product.createdAt && Number.isFinite(Date.parse(product.createdAt)) ? product.createdAt : date, updatedAt: product.updatedAt && Number.isFinite(Date.parse(product.updatedAt)) ? product.updatedAt : date };
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Saved demo products have duplicate IDs.");
  return { products: rows, categories: names as string[] };
}

export function saveDemoCatalog(products: CatalogProduct[], categories: string[], path: string, body: unknown, now = new Date(), categorySeo: CategorySeo = restoreCategorySeo(undefined, categories)) {
  const input = body as Record<string, unknown>;
  if (path === "/api/admin/categories") {
    const name = catalogName(input.name, "category", 80);
    if (input.version !== undefined) {
      const current = Object.hasOwn(categorySeo, name) ? categorySeo[name] : undefined;
      if (!current || current.version !== input.version) throw new Error("Reload this category before saving SEO changes.");
      if (input.seo === undefined) throw new Error("Enter SEO details before saving.");
      const seo = assignCatalogSeo(catalogSeo(input.seo, name), name, new Set(Object.entries(categorySeo).filter(([key]) => key !== name).map(([, value]) => value.slug)));
      return { products, categories, categorySeo: { ...categorySeo, [name]: { ...seo, version: current.version + 1 } } };
    }
    if (name.toLowerCase() === "all") throw new Error("All is reserved for catalogue filters. Choose a different category name.");
    if (categories.some(category => category.toLowerCase() === name.toLowerCase())) throw new Error("This category already exists.");
    const seo = assignCatalogSeo(input.seo === undefined ? undefined : catalogSeo(input.seo, name), name, new Set(Object.values(categorySeo).map(value => value.slug)));
    return { products, categories: [...categories, name], categorySeo: { ...categorySeo, [name]: { ...seo, version: 1 } } };
  }
  const importing = path.endsWith("/import"), editing = !importing && path.startsWith("/api/admin/products/");
  const current = editing ? products.find(product => product.id === decodeURIComponent(path.split("/").at(-1)!)) : undefined;
  if (editing && (!current || current.version !== input.version)) throw new Error("Reload this demo product before saving.");
  const rows = importing ? input.products : [input];
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error("Import 1–500 products at a time.");
  const used = new Set(products.filter(product => product.id !== current?.id).map(product => product.seo?.slug).filter((slug): slug is string => !!slug));
  const next = rows.map(value => {
    const product = catalogInput(value, categories);
    return { id: current?.id ?? `MT-${crypto.randomUUID()}`, name: product.name, category: product.category, price: product.pricePaise / 100, status: product.status as Product["status"], seo: assignCatalogSeo(product.seo ?? current?.seo, product.name, used), sales: current?.sales ?? 0, color: current?.color ?? ["blue", "purple", "green", "pink"][categories.indexOf(product.category) % 4], version: (current?.version ?? 0) + 1, createdAt: current?.createdAt ?? now.toISOString(), updatedAt: now.toISOString() };
  });
  const combined = [...next, ...products.filter(product => product.id !== current?.id)];
  if (new Set(combined.map(product => `${product.name.toLowerCase()}|${product.category.toLowerCase()}`)).size !== combined.length) throw new Error("A product with this name and category already exists.");
  return { products: combined, categories, categorySeo };
}

export function restoreAdminDemo(saved: Record<string, unknown> = {}, now = new Date()) {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("Saved demo data is invalid.");
  const seededAt = typeof saved.demoAsOf === "string" && Number.isFinite(Date.parse(saved.demoAsOf)) ? saved.demoAsOf : now.toISOString();
  const catalog = demoCatalog(saved.products ?? initialProducts, saved.categories ?? categories, new Date(seededAt));
  const categorySeo = restoreCategorySeo(saved.categorySeo, catalog.categories);
  let customers = createDemoCustomerData(new Date(seededAt));
  if (saved.createdCustomers !== undefined) {
    if (!Array.isArray(saved.createdCustomers) || !saved.createdCustomers.every(isCreatedCustomer)) throw new Error("Saved demo customers are invalid.");
    const rows = [...customers.customers, ...saved.createdCustomers];
    if (new Set(rows.map(customer => customer.id)).size !== rows.length || new Set(rows.map(customer => customer.email.toLowerCase())).size !== rows.length) throw new Error("Saved demo customers contain duplicates.");
    customers = { ...customers, customers: rows };
  }
  const events = saved.paymentEvents ?? [];
  if (!isPaymentEvents(events)) throw new Error("Saved demo payment changes are invalid.");
  customers = restoreDemoPaymentEvents(customers, events);
  customers = { ...customers, asOf: now.toISOString() };
  const licenses = saved.licenseStore;
  if (licenses !== undefined && (!isLicenseStore(licenses) || licenses.source !== "demo")) throw new Error("Saved demo licences are invalid. Live keys cannot be used in preview.");
  return { ...catalog, categorySeo, customers, events: events as PaymentEvent[], licenses: licenses ? ensureDemoOrderLicenses(customers, licenses as LicenseStore, now) : createDemoLicenseStore(customers), seededAt };
}
