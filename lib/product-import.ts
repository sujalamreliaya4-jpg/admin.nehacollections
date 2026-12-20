import { categories } from "./data.ts";
import type { Product } from "./data.ts";

export const productImportHeaders = ["name", "category", "price", "status", "sku", "stock"];
export const productImportRowLimit = 500;
export const productImportByteLimit = 1024 * 1024;
export type ProductImportRow = {
  line: number;
  values: string[];
  errors: string[];
  product: Pick<Product, "name" | "category" | "price" | "status" | "sku" | "stock"> | null;
};

function readCsv(text: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], field = "", quoted = false, closed = false, line = 1, startLine = 1;
  function endField() {
    cells.push(field.trim());
    field = "";
    closed = false;
  }
  function endRow() {
    endField();
    if (cells.some(Boolean)) rows.push({ line: startLine, cells });
    cells = [];
    if (rows.length > productImportRowLimit + 1) throw new Error(`Import up to ${productImportRowLimit} products at a time.`);
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        field += char;
        if (char === "\n" || (char === "\r" && text[i + 1] !== "\n")) line++;
      }
    } else if (char === ",") endField();
    else if (char === "\r" || char === "\n") {
      endRow();
      if (char === "\r" && text[i + 1] === "\n") i++;
      line++;
      startLine = line;
    } else if (closed) {
      if (char !== " " && char !== "\t") throw new Error(`Row ${line}: unexpected text after a closing quote.`);
    } else if (char === '"') {
      if (field) throw new Error(`Row ${line}: quote the entire cell when it contains quotes.`);
      quoted = true;
    } else field += char;
  }
  if (quoted) throw new Error(`Row ${startLine}: a quoted cell is missing its closing quote.`);
  endRow();
  return rows;
}

function productIdentity(name: string, category: string) {
  return JSON.stringify([name.trim().toLowerCase(), category.toLowerCase()]);
}

export function previewProductImport(text: string, existing: Product[], availableCategories: string[] = categories): ProductImportRow[] {
  if (new TextEncoder().encode(text).length > productImportByteLimit) throw new Error("Choose a CSV file no larger than 1 MB.");
  const [header, ...rows] = readCsv(text.replace(/^\uFEFF/, ""));
  if (!header) throw new Error("The CSV file is empty. Download the template to get started.");
  const headers = header.cells.map((cell) => cell.toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some((cell) => !productImportHeaders.includes(cell)) || ["name", "category", "price"].some((cell) => !headers.includes(cell))) {
    throw new Error("Use the template columns: name, category, price and optional status, sku and stock. Remove other columns.");
  }
  if (!rows.length) throw new Error("Add at least one product below the CSV header.");
  const existingNames = new Set(existing.map((product) => productIdentity(product.name, product.category)));
  const seen = new Set<string>();
  const skus = new Set(existing.map(product => product.sku?.toLowerCase()).filter(Boolean));
  return rows.map(({ line, cells }) => {
    const values = productImportHeaders.map((column) => cells[headers.indexOf(column)] ?? "");
    const [name, categoryInput, priceInput, statusInput, sku, stockInput] = values;
    const category = availableCategories.find((value) => value.toLowerCase() === categoryInput.toLowerCase());
    const status = statusInput ? ["Draft", "Published"].find((value) => value.toLowerCase() === statusInput.toLowerCase()) : "Draft";
    const price = Number(priceInput);
    const errors: string[] = [];
    if (sku && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(sku)) errors.push("SKU must contain 1–80 letters, numbers, dots, hyphens or underscores.");
    if (sku && skus.has(sku.toLowerCase())) errors.push("Duplicate SKU in the catalogue or file.");
    if (sku) skus.add(sku.toLowerCase());
    if (stockInput && (!/^(0|[1-9][0-9]*)$/.test(stockInput) || Number(stockInput) > 1000000)) errors.push("Stock must be a whole number from 0 to 1000000.");
    if (cells.length !== headers.length) errors.push(`Expected ${headers.length} columns; found ${cells.length}.`);
    if (!name || name.length > 100) errors.push("Name must contain 1–100 characters.");
    if (!category) errors.push(`Category must be ${availableCategories.join(", ")}.`);
    if (!/^\d+(?:\.\d{1,2})?$/.test(priceInput) || !Number.isFinite(price) || price > 1000000) errors.push("Price must be 0–1000000 INR, with up to 2 decimal places.");
    if (!status) errors.push("Status must be Draft or Published.");
    if (name && category) {
      const identity = productIdentity(name, category);
      if (existingNames.has(identity)) errors.push("A product with this name and category already exists.");
      else if (seen.has(identity)) errors.push("Duplicate name and category in this file.");
      seen.add(identity);
    }
    return { line, values, errors, product: errors.length ? null : { name, category: category!, price, status: status as Product["status"], ...(sku ? {sku} : {}), stock: stockInput ? Number(stockInput) : 0 } };
  });
}

export function createImportedProducts(rows: ProductImportRow[], existing: Product[]): Product[] {
  if (!rows.length || rows.length > productImportRowLimit || rows.some((row) => !row.product || row.errors.length)) throw new Error("Fix every row before importing products.");
  const names = new Set(existing.map((product) => productIdentity(product.name, product.category)));
  return rows.map((row) => {
    const product = row.product!;
    const identity = productIdentity(product.name, product.category);
    if (names.has(identity)) throw new Error("The catalogue changed. Upload the file again to check for duplicates.");
    names.add(identity);
    return { ...product, id: `MT-${Date.now()}-${crypto.randomUUID()}`, sales: 0, color: ["blue", "purple", "green", "pink"][categories.indexOf(product.category)] };
  });
}
