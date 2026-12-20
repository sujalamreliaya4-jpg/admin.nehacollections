import { productDetailsInput, productVariantsInput, validProductExtensions } from "./product-details.ts";
import type { Product } from "./data.ts";

export type CatalogSeo = { title: string; description: string; slug: string; imageAlt: string };
export type CategorySeo = Record<string, CatalogSeo & { version: number }>;
export type CatalogProduct = Product & { version: number; createdAt: string; updatedAt: string; seo?: CatalogSeo };
export type CatalogSnapshot = { source: "database"; products: CatalogProduct[]; categories: string[]; categorySeo: CategorySeo };
export type CatalogCollection = {
  id: string; name: string; title: string; subtitle: string; description: string;
  slug: string; block: string; link: string; image: string; imageAlt: string;
  status: "Draft" | "Published"; rank: number; productIds: string[]; version: number; updatedAt: string;
};

export class CatalogError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export function catalogName(value: unknown, label: string, maximum: number) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new CatalogError(`Enter a ${label} of 1–${maximum} characters.`);
  }
  return value.trim();
}

export function seoSlug(name: string) {
  return (name.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)?.join("-") ?? "design").slice(0, 120).replace(/-+$/g, "");
}

export function catalogCollectionInput(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Enter valid collection details.");
  const input = value as Record<string, unknown>;
  const name = catalogName(input.name, "collection name", 100).replace(/\s+/gu, " ");
  function text(key: string, maximum: number, fallback = "") {
    const value = input[key] === undefined ? fallback : input[key];
    if (typeof value !== "string" || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new CatalogError(`${key} must be text of up to ${maximum} characters.`);
    return value.trim();
  }
  const link = text("link", 500), image = text("image", 100);
  if (link) {
    let url: URL;
    try { url = new URL(link, "https://collection.invalid"); } catch { throw new CatalogError("Use a website path or HTTPS collection link."); }
    if ((!link.startsWith("/") && !link.startsWith("https://")) || link.startsWith("//") || /[\\\s]/u.test(link) || url.protocol !== "https:" || url.username || url.password) throw new CatalogError("Use a website path or HTTPS collection link.");
  }
  if (image && !/^\/api\/store\/images\/[a-f0-9-]{36}$/.test(image)) throw new CatalogError("Upload a valid collection image.");
  const status = input.status === undefined ? "Draft" : input.status, rank = input.rank === undefined ? 0 : input.rank;
  if (status !== "Draft" && status !== "Published") throw new CatalogError("Choose Draft or Published.");
  if (typeof rank !== "number" || !Number.isSafeInteger(rank) || rank < 0 || rank > 1000000) throw new CatalogError("Rank must be a whole number from 0 to 1000000.");
  if (!Array.isArray(input.productIds) || input.productIds.length > 5000 || input.productIds.some(id => typeof id !== "string" || !/^[\w-]{1,100}$/.test(id)) || new Set(input.productIds).size !== input.productIds.length) throw new CatalogError("Choose up to 5000 different products.");
  return { name, title: text("title", 150, name) || name, subtitle: text("subtitle", 200), description: text("description", 5000), slug: catalogSeo({ slug: input.slug }, name).slug, block: text("block", 100), link, image, imageAlt: text("imageAlt", 200, name) || name, status, rank, productIds: input.productIds as string[] };
}

export function catalogSeo(value: unknown, name: string): CatalogSeo {
  if (value === undefined) value = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Enter valid SEO details.");
  const input = value as Record<string, unknown>;
  function text(key: string, label: string, maximum: number, fallback = "") {
    const value = input[key] === undefined ? fallback : input[key];
    if (typeof value !== "string" || value.trim().length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new CatalogError(`${label} must be text of up to ${maximum} characters.`);
    return (value.trim() || fallback).trim().replace(/\s+/gu, " ");
  }
  const slug = text("slug", "URL slug", 120, seoSlug(name));
  if (slug !== slug.toLowerCase() || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u.test(slug)) throw new CatalogError("Use lowercase letters, numbers and single hyphens in the URL slug.");
  return { title: text("title", "SEO title", 70, name.slice(0, 70)), description: text("description", "Meta description", 320), slug, imageAlt: text("imageAlt", "Image alt text", 200, name) };
}

export function assignCatalogSeo(value: CatalogSeo | undefined, name: string, used: Set<string>) {
  const seo = catalogSeo(value, name), base = seo.slug;
  if (value && used.has(base)) throw new CatalogError("This URL slug is already used. Choose a different slug.", 409);
  for (let suffix = 2; used.has(seo.slug); suffix++) seo.slug = `${base.slice(0, 110).replace(/-+$/g, "")}-${suffix}`;
  used.add(seo.slug);
  return seo;
}

function isCatalogSeo(value: unknown): value is CatalogSeo {
  try {
    const seo = catalogSeo(value, "");
    return !!value && Object.entries(seo).every(([key, text]) => (value as Record<string, unknown>)[key] === text);
  } catch { return false; }
}

export function restoreCategorySeo(value: unknown, names: string[]): CategorySeo {
  if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) throw new CatalogError("Saved category SEO is invalid.");
  const saved = (value ?? {}) as CategorySeo, used = new Set<string>();
  for (const name of Object.keys(saved)) if (!names.includes(name)) throw new CatalogError("Saved category SEO is invalid.");
  return Object.fromEntries(names.map(name => {
    const entry = Object.hasOwn(saved, name) ? saved[name] : undefined;
    if (entry !== undefined && (!isCatalogSeo(entry) || !Number.isSafeInteger(entry.version) || entry.version < 1)) throw new CatalogError("Saved category SEO is invalid.");
    return [name, { ...assignCatalogSeo(entry, name, used), version: entry?.version ?? 1 }];
  }));
}

export function catalogInput(value: unknown, categories: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("Enter valid product details.");
  const input = value as Record<string, unknown>;
  const name = catalogName(input.name, "product name", 100);
  const categoryInput = catalogName(input.category, "category", 80);
  const category = categories.find((name) => name.toLowerCase() === categoryInput.toLowerCase());
  if (!category) throw new CatalogError("Choose an existing category.");
  const price = typeof input.price === "number" || typeof input.price === "string" ? String(input.price).trim() : "";
  if (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) > 1000000) throw new CatalogError("Price must be 0–1000000 INR with up to 2 decimal places.");
  const [rupees, fraction = ""] = price.split(".");
  const pricePaise = Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  if (input.status !== "Draft" && input.status !== "Published") throw new CatalogError("Choose Draft or Published.");
  const sku = input.sku === undefined ? undefined : catalogName(input.sku, "SKU", 80);
  if (sku !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sku)) throw new CatalogError("SKU must use letters, numbers, dots, hyphens or underscores.");
  const stock = input.stock === undefined ? undefined : Number(input.stock);
  if (stock !== undefined && (!/^(0|[1-9][0-9]*)$/.test(String(input.stock)) || !Number.isSafeInteger(stock) || stock > 1000000)) throw new CatalogError("Stock must be a whole number from 0 to 1000000.");
  const details = input.details === undefined ? undefined : productDetailsInput(input.details);
  const variants = input.variants === undefined ? undefined : productVariantsInput(input.variants);
  if (details?.mrp !== null && details?.mrp !== undefined && details.mrp < Number(price)) throw new CatalogError("MRP cannot be below selling price.");
  if (input.archived !== undefined && typeof input.archived !== "boolean") throw new CatalogError("Choose a valid archive state.");
  return { details, variants, archived: input.archived as boolean | undefined, name, category, pricePaise, status: input.status, sku, stock, seo: input.seo === undefined ? undefined : catalogSeo(input.seo, name) };
}

export function isCatalogSnapshot(value: unknown): value is CatalogSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as CatalogSnapshot;
  return snapshot.source === "database" && Array.isArray(snapshot.categories) && snapshot.categories.length > 0 &&
    snapshot.categories.every((name) => typeof name === "string" && name.trim().length > 0 && name.length <= 80) &&
    new Set(snapshot.categories.map((name) => name.toLowerCase())).size === snapshot.categories.length &&
    Array.isArray(snapshot.products) && snapshot.products.every((product) => product &&
      typeof product.id === "string" && /^[\w-]{1,100}$/.test(product.id) && typeof product.name === "string" && product.name.trim().length > 0 && product.name.length <= 100 &&
      (product.sku === undefined || typeof product.sku === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(product.sku)) &&
      (product.stock === undefined || Number.isSafeInteger(product.stock) && product.stock >= 0 && product.stock <= 1000000) &&
      snapshot.categories.includes(product.category) && Number.isFinite(product.price) && product.price >= 0 && product.price <= 1000000 &&
      ["Published", "Draft"].includes(product.status) && Number.isSafeInteger(product.sales) && product.sales >= 0 &&
      typeof product.color === "string" && ["blue", "purple", "green", "pink"].includes(product.color) &&
      Number.isSafeInteger(product.version) && product.version > 0 && typeof product.createdAt === "string" && Number.isFinite(Date.parse(product.createdAt)) &&
      typeof product.updatedAt === "string" && Number.isFinite(Date.parse(product.updatedAt)) && isCatalogSeo(product.seo) && validProductExtensions(product)) &&
    new Set(snapshot.products.map((product) => product.id)).size === snapshot.products.length &&
    new Set(snapshot.products.map((product) => product.seo!.slug)).size === snapshot.products.length &&
    !!snapshot.categorySeo && typeof snapshot.categorySeo === "object" && !Array.isArray(snapshot.categorySeo) &&
    Object.keys(snapshot.categorySeo).length === snapshot.categories.length && snapshot.categories.every(name => Object.hasOwn(snapshot.categorySeo, name) && isCatalogSeo(snapshot.categorySeo[name]) && Number.isSafeInteger(snapshot.categorySeo[name].version) && snapshot.categorySeo[name].version > 0) &&
    new Set(Object.values(snapshot.categorySeo).map(seo => seo.slug)).size === snapshot.categories.length;
}
