"use client";
import { adminDemoMode } from "../lib/admin-demo";

import { useRef, useState } from "react";
import { ArrowDownToLine, ArrowLeft, Check, CircleAlert, FileSpreadsheet, Info, Upload } from "lucide-react";
import { money } from "../lib/data";
import type { Product } from "../lib/data";
import { previewProductImport, productImportByteLimit, productImportHeaders, productImportRowLimit } from "../lib/product-import";
import type { ProductImportRow } from "../lib/product-import";
import Modal from "./modal";

export default function BulkProducts({ products, categories, onBack, onImport, onDownload }: {
  products: Product[];
  categories: string[];
  onBack: () => void;
  onImport: (rows: ProductImportRow[]) => Promise<number>;
  onDownload: (name: string, rows: (string | number)[][]) => void;
}) {
  const [step, setStep] = useState(0);
  const [rows, setRows] = useState<ProductImportRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [imported, setImported] = useState(0);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const readingFile = useRef(false);
  const importing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const invalid = rows.filter((row) => row.errors.length);
  const published = rows.filter((row) => row.product?.status === "Published").length;

  function moveTo(next: number) {
    setStep(next);
    heading.current?.focus();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function reset() {
    setRows([]);
    setFileName("");
    setError("");
    moveTo(0);
  }
  async function readFile(files: FileList | null) {
    if (readingFile.current || !files?.length) return;
    setError("");
    setRows([]);
    const file = files[0];
    if (files.length !== 1 || !file.name.toLowerCase().endsWith(".csv")) {
      setError("Choose one .csv file. Save Excel workbooks as CSV UTF-8 first.");
      return;
    }
    if (file.size > productImportByteLimit) { setError("Choose a CSV file no larger than 1 MB."); return; }
    readingFile.current = true;
    setReading(true);
    try {
      const preview = previewProductImport(await file.text(), products, categories);
      setRows(preview);
      setFileName(file.name);
      moveTo(1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This file could not be read. Choose it again.");
    } finally {
      readingFile.current = false;
      setReading(false);
    }
  }
  async function importProducts() {
    if (importing.current) return;
    importing.current = true;
    setSaving(true);
    try {
      const count = await onImport(rows);
      setImported(count);
      setConfirm(false);
      setError("");
      moveTo(2);
    } catch (cause) {
      setConfirm(false);
      setError(cause instanceof Error ? cause.message : "Products could not be saved. Please try again.");
    } finally {
      importing.current = false;
      setSaving(false);
    }
  }

  return <div className="bulk-products">
    <div className="page-heading">
      <div>
        <button className="back-button" onClick={onBack}><ArrowLeft size={15} />Products</button>
        <h1 ref={heading} tabIndex={-1}>Bulk products</h1>
        <p>Add multiple products to your catalogue in one import.</p>
      </div>
      {step < 2 && <button className="button" onClick={() => onDownload("all-in-one-admin-product-import-template", [productImportHeaders, ["New Product", categories[0], "799.00", "Draft", "NC-001", "10"], ["Another Product", categories[1] ?? categories[0], "1299.00", "Draft", "NC-002", "5"]])}><ArrowDownToLine size={16} />Download template</button>}
    </div>

    <ol className="bulk-steps" aria-label="Import progress">
      {["Upload CSV", "Review products", "Complete"].map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} className={index <= step ? "active" : ""}>
        <span aria-hidden="true">{index < step ? <Check size={15} /> : index + 1}</span>{label}
      </li>)}
    </ol>
    {error && <p className="bulk-error" role="alert"><CircleAlert size={18} />{error}</p>}

    {step === 0 && <div className="bulk-upload-grid">
      <section className="card bulk-upload-card" aria-labelledby="bulk-upload-title">
        <h2 id="bulk-upload-title">Upload your product file</h2>
        <p className="muted">Fill in the template, then upload it to check your products.</p>
        <div className={`bulk-dropzone ${dragging ? "dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); if (!reading) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void readFile(event.dataTransfer.files); }} aria-busy={reading}>
          <span className="bulk-upload-icon"><Upload size={24} /></span>
          <h3>{reading ? "Checking your file…" : "Drag and drop your CSV here"}</h3>
          <p>CSV UTF-8 · Up to {productImportRowLimit} products · Maximum 1 MB</p>
          <input ref={fileInput} className="sr-only" type="file" accept=".csv,text/csv" aria-label="Upload product CSV" disabled={reading} onChange={(event) => { void readFile(event.currentTarget.files); event.currentTarget.value = ""; }} />
          <button className="button primary" disabled={reading} onClick={() => fileInput.current?.click()}><FileSpreadsheet size={16} />{reading ? "Checking file…" : "Choose CSV file"}</button>
        </div>
        <div className="form-info"><Info size={18} /><p>Products are added only after you review and confirm. Existing products are kept.</p></div>
      </section>
      <aside className="card bulk-guide">
        <h2>Prepare your CSV</h2>
        <p>Use these column names in the first row.</p>
        <dl>
          <div><dt>name <span>Required</span></dt><dd>Product name, up to 100 characters.</dd></div>
          <div><dt>category <span>Required</span></dt><dd>{categories.join(", ")}.</dd></div>
          <div><dt>price <span>Required</span></dt><dd>INR amount from 0 to 10,00,000. Up to 2 decimal places, without ₹ or commas.</dd></div>
          <div><dt>sku <span>Optional</span></dt><dd>Unique product code. An omitted SKU is generated from the product ID.</dd></div>
          <div><dt>stock <span>Optional</span></dt><dd>Whole number of available units. Defaults to 0 (sold out).</dd></div>
          <div><dt>status <span>Optional</span></dt><dd>Draft or Published. Leave blank for Draft.</dd></div>
        </dl>
        <p className="bulk-guide-note">A matching product name and category is treated as a duplicate. Fix duplicates before importing.</p>
        <p className="bulk-guide-note">{adminDemoMode ? "Catalogue details stay in your demo preview on this device." : "Catalogue details are saved to your workspace database."} Design files and images are not part of the CSV import.</p>
      </aside>
    </div>}

    {step === 1 && <section className="card bulk-review" aria-labelledby="bulk-review-title">
      <header className="bulk-review-heading">
        <div><h2 id="bulk-review-title">Review your products</h2><p className="bulk-file-name"><FileSpreadsheet size={16} />{fileName}</p></div>
        <button className="button" onClick={reset}>Replace file</button>
      </header>
      <div className="bulk-counts" aria-live="polite"><span><strong>{rows.length}</strong> Total rows</span><span><strong>{rows.length - invalid.length}</strong> Ready to import</span><span className={invalid.length ? "bulk-invalid" : ""}><strong>{invalid.length}</strong> Rows to fix</span></div>
      {invalid.length > 0 ? <div className="bulk-review-warning" role="alert"><div><strong>Fix {invalid.length} {invalid.length === 1 ? "row" : "rows"} before importing</strong><p>Download the error report, correct your original CSV, then upload it again. No products have been added.</p></div><button className="button" onClick={() => onDownload("all-in-one-admin-product-import-errors", [["CSV row", ...productImportHeaders, "Errors"], ...invalid.map((row) => [row.line, ...row.values, row.errors.join(" ")])])}><ArrowDownToLine size={16} />Download errors</button></div> : <p className="bulk-review-notice"><Check size={17} />All rows passed validation. {published} Published · {rows.length - published} Draft.</p>}
      <div className="table-scroll bulk-preview-scroll" tabIndex={0} role="region" aria-label="Product import preview">
        <table className="data-table bulk-preview-table">
          <thead><tr>{["CSV row", "Product name", "Category", "Price (INR)", "Status", "SKU", "Stock", "Validation"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.line} className={row.errors.length ? "bulk-row-error" : ""}>
            <td>{row.line}</td><td>{row.values[0] || "—"}</td><td>{row.product?.category ?? (row.values[1] || "—")}</td><td>{row.product ? money(row.product.price) : row.values[2] || "—"}</td><td>{row.product?.status ?? (row.values[3] || "Draft")}</td>
            <td>{row.values[4] || "Auto"}</td><td>{row.values[5] || "0"}</td>
            <td>{row.errors.length ? <ul>{row.errors.map((message) => <li key={message}>{message}</li>)}</ul> : <span className="bulk-ready"><Check size={14} />Ready</span>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <footer className="bulk-review-footer"><p>New products only. Existing products will keep their details.</p><div className="heading-actions"><button className="button" onClick={onBack}>Cancel</button><button className="button primary" disabled={invalid.length > 0 || !rows.length} onClick={() => { setError(""); setConfirm(true); }}>Continue to import</button></div></footer>
    </section>}

    {step === 2 && <section className="card bulk-success" aria-labelledby="bulk-success-title">
      <span className="bulk-success-icon"><Check size={30} /></span>
      <h2 id="bulk-success-title">{imported} {imported === 1 ? "product" : "products"} imported</h2>
      <p role="status">{adminDemoMode ? "Your products have been added to the demo list on this device." : "Your products have been added to the list and saved to the workspace database."}</p>
      <p className="muted">{published} Published · {imported - published} Draft</p>
      <div className="heading-actions"><button className="button" onClick={reset}>Import another file</button><button className="button primary" onClick={onBack}>View products</button></div>
    </section>}

    {confirm && <Modal title="Confirm product import" onClose={() => setConfirm(false)} preventClose={saving}>
      <div className="bulk-confirm" aria-busy={saving}><p>Add <strong>{rows.length} new {rows.length === 1 ? "product" : "products"}</strong> from <strong>{fileName}</strong>?</p><p>{published} Published · {rows.length - published} Draft</p><p className="muted">{adminDemoMode ? "These catalogue details will be saved in your demo preview on this device." : "These catalogue details will be saved to the workspace database."} Website publishing and design file uploads are not connected yet.</p></div>
      <div className="modal-actions"><button className="button" data-close-dialog disabled={saving}>Back to review</button><button className="button primary" onClick={importProducts} disabled={saving}><Upload size={16} />{saving ? "Importing…" : `Import ${rows.length} ${rows.length === 1 ? "product" : "products"}`}</button></div>
    </Modal>}
  </div>;
}
