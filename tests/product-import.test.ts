import test from "node:test";
import assert from "node:assert/strict";
import { initialProducts, isProduct, toCsv } from "../lib/data.ts";
import { createImportedProducts, previewProductImport, productImportHeaders } from "../lib/product-import.ts";

const header = "name,category,price,status\r\n";

test("template imports normalize categories and default blank status to Draft", () => {
  const csv = "\uFEFF" + toCsv([productImportHeaders, ["New Floral Design", "hotfix", "799.50", "", "NC-001", "10"], ["New Threadwork", "EMBROIDERY", "0", "published", "NC-002", "5"]]);
  const rows = previewProductImport(csv, initialProducts);
  assert.ok(rows.every((row) => !row.errors.length));
  assert.equal(rows[0].product?.status, "Draft");
  assert.equal(rows[0].product?.price, 799.5);
  assert.equal(rows[1].product?.category, "Embroidery");
  assert.equal(rows[1].product?.status, "Published");
  const products = createImportedProducts(rows, initialProducts);
  assert.equal(products.length, 2);
  assert.ok(products.every(isProduct));
  assert.equal(new Set(products.map((product) => product.id)).size, 2);
  assert.ok(products.every((product) => product.sales === 0));
  assert.equal(initialProducts.length, 8);
});

test("CSV parsing handles quoted commas, escaped quotes, newlines, CRLF and blank lines", () => {
  const rows = previewProductImport(header + '\r\n"Floral, \"\"Royal\"\"\nDesign",Jacquard,12.25,Draft\r\n\r\nPlain,Beads,5,Published\r\n', []);
  assert.equal(rows[0].product?.name, 'Floral, "Royal"\nDesign');
  assert.deepEqual(rows.map((row) => row.line), [3, 6]);
  assert.ok(rows.every((row) => !row.errors.length));
  assert.equal(previewProductImport('name,category,price\nSimple,Hotfix,1', [])[0].product?.status, "Draft");
  assert.equal(previewProductImport('price,status,category,name\n2,Draft,Beads,Reordered', [])[0].product?.name, "Reordered");
});

test("invalid rows show all errors and block the entire import", () => {
  const rows = previewProductImport(header + "Good,Hotfix,1,Draft\n,Unknown,-2,Live\nExtra,Beads,1,Draft,unexpected", []);
  assert.equal(rows[1].errors.length, 4);
  assert.match(rows[2].errors.join(" "), /Expected 4 columns/);
  assert.throws(() => createImportedProducts(rows, []), /Fix every row/);
  assert.throws(() => createImportedProducts([], []), /Fix every row/);
  for (const price of ["", "NaN", "Infinity", "0x10", "1e3", "1.001", "1000000.01", "₹100", "-1"]) {
    assert.match(previewProductImport(header + `Bad,Hotfix,${price},Draft`, [])[0].errors.join(" "), /Price must/);
  }
  assert.equal(previewProductImport(header + "Maximum,Hotfix,1000000,Published", [])[0].errors.length, 0);
  assert.match(previewProductImport(header + `${"x".repeat(101)},Hotfix,1,Draft`, [])[0].errors.join(" "), /Name must/);
});

test("duplicates in the catalogue and file are rejected without changing existing products", () => {
  const rows = previewProductImport(header + " royal floral hotfix ,HOTFIX,2,Draft\nNew,Beads,1,Draft\n new ,beads,2,Published\nNew,Jacquard,1,Draft", initialProducts);
  assert.match(rows[0].errors.join(" "), /already exists/);
  assert.match(rows[2].errors.join(" "), /Duplicate/);
  assert.equal(rows[3].errors.length, 0);
  const valid = previewProductImport(header + "New,Beads,1,Draft", []);
  const imported = createImportedProducts(valid, []);
  assert.throws(() => createImportedProducts(valid, imported), /catalogue changed/);
});

test("empty files, malformed CSV, bad headers and limits fail with actionable errors", () => {
  for (const csv of ["", "\uFEFF\n , , "]) assert.throws(() => previewProductImport(csv, []), /empty/);
  assert.throws(() => previewProductImport(header, []), /at least one/);
  for (const csv of ["name,price\nA,2", "name,name,price\nA,A,2", "name,category,price,image\nA,Beads,1,a.png"]) assert.throws(() => previewProductImport(csv, []), /template columns/);
  assert.throws(() => previewProductImport(header + '"Unclosed,Hotfix,2,Draft', []), /closing quote/);
  assert.throws(() => previewProductImport(header + '"Closed"oops,Hotfix,2,Draft', []), /unexpected text/);
  assert.throws(() => previewProductImport(header + 'Bad"quote,Hotfix,2,Draft', []), /quote the entire cell/);
  assert.throws(() => previewProductImport("x".repeat(1024 * 1024 + 1), []), /1 MB/);
  const csv = header + Array.from({ length: 500 }, (_, i) => `Product ${i},Hotfix,1,Draft`).join("\n");
  assert.equal(createImportedProducts(previewProductImport(csv, []), []).length, 500);
  assert.throws(() => previewProductImport(csv + "\nOverflow,Hotfix,1,Draft", []), /500 products/);
});

test("error reports escape formula-like names with the existing CSV protection", () => {
  const [row] = previewProductImport(header + "=SUM(A1),Bad,invalid,Draft", []);
  const csv = toCsv([[row.line, ...row.values, row.errors.join(" ")]]);
  assert.match(csv, /"'=SUM\(A1\)"/);
});
