"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ImagePlus, Plus, Trash2 } from "lucide-react";
import type { CatalogProduct } from "../lib/catalog";
import { emptyProductDetails } from "../lib/product-details";
import type { ProductDetails, ProductVariant } from "../lib/product-details";
import SeoFields from "./seo-fields";

export default function ProductEditor({ product, categories, catalogReady, saving, error, onSubmit, onCancel, onUploading }: {
  product: CatalogProduct | null; categories: string[]; catalogReady: boolean; saving: boolean; error: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void; onUploading: (value: boolean) => void;
}) {
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(String(product?.price ?? ""));
  const [stock, setStock] = useState(String(product?.stock ?? 0));
  const [status, setStatus] = useState(product?.status ?? "Draft");
  const [details, setDetails] = useState<ProductDetails>(() => structuredClone(product?.details ?? emptyProductDetails));
  const [variants, setVariants] = useState<ProductVariant[]>(() => structuredClone(product?.variants ?? []));
  const [uploading, setUploading] = useState(false), [uploadError, setUploadError] = useState("");
  const errorRef = useRef<HTMLDivElement>(null), imageInputId = useId();
  const busy = saving || uploading;
  const chart = details.sizeChart;
  const totalStock = variants.reduce((sum, variant) => sum + variant.stock, 0);

  useEffect(() => {
    if (error) { errorRef.current?.focus(); errorRef.current?.scrollIntoView({ block: "center" }); }
  }, [error]);

  function change<K extends keyof ProductDetails>(key: K, value: ProductDetails[K]) {
    setDetails(current => ({ ...current, [key]: value }));
  }
  function updateVariant(id: string, patch: Partial<ProductVariant>) {
    setVariants(current => current.map(row => row.id === id ? { ...row, ...patch } : row));
  }
  async function upload(files: File[]) {
    if (busy || !files.length) return;
    if (details.images.length + files.length > 10) { setUploadError("Add up to 10 photos per product."); return; }
    setUploading(true); onUploading(true); setUploadError("");
    try {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name}: maximum photo size is 5 MB.`);
        const response = await fetch("/api/admin/product-images", { method: "POST", headers: { "Content-Type": file.type }, body: file });
        const image = await response.json();
        if (!response.ok) throw new Error(image.error ?? "Photo upload failed.");
        setDetails(current => ({ ...current, images: [...current.images, { url: image.url, alt: name.trim() || file.name.replace(/\.[^.]+$/, "") }] }));
      }
    } catch (error) { setUploadError(error instanceof Error ? error.message : "Photo upload failed."); }
    finally { setUploading(false); onUploading(false); }
  }

  return <form className="product-composer" onSubmit={onSubmit} aria-busy={busy} onInvalidCapture={event => {
    let section = (event.target as HTMLElement).closest("details");
    while (section) { section.open = true; section = section.parentElement?.closest("details") ?? null; }
  }}>
    <input type="hidden" name="details" value={JSON.stringify(details)} />
    <input type="hidden" name="variants" value={JSON.stringify(variants)} />
    <div className="product-composer-header">
      <div><button className="back-button" type="button" disabled={busy} onClick={onCancel}><ArrowLeft size={15} />Products</button>
        <div className="product-composer-title"><h1>{product ? "Edit Product" : "New Product"}</h1><span className={`status ${status.toLowerCase()}`}>{status}</span></div>
        <p className="muted">Add the essentials below. Fields marked <span className="field-required">*</span> are required.</p>
      </div>
      <div className="heading-actions"><button className="button" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
        <button className="button primary" type="submit" disabled={!catalogReady || busy}><Check size={16} />{saving ? "Saving…" : uploading ? "Uploading…" : product ? "Save changes" : "Create product"}</button>
      </div>
    </div>
    {error && <div ref={errorRef} className="payment-error" role="alert" tabIndex={-1}><span>{error}</span></div>}
    <div className="product-composer-layout">
      <div className="product-composer-main">
        <section className="card">
          <div className="product-composer-card-heading"><h2>Product information</h2><p>Name and description shown to your customers.</p></div>
          <fieldset disabled={busy} className="product-composer-fields">
            <label><span>Product name <span className="field-required" aria-hidden="true">*</span></span><input name="name" value={name} onChange={event => setName(event.target.value)} required maxLength={100} placeholder="e.g. Floral Cotton Kurti" /></label>
            <div className="form-columns">
              <label><span>Category <span className="field-required" aria-hidden="true">*</span></span><select name="category" defaultValue={product?.category ?? ""} disabled={!catalogReady || busy} required><option value="" disabled>Choose a category</option>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
              <label><span>SKU <span className="field-required" aria-hidden="true">*</span></span><input name="sku" defaultValue={product?.sku ?? ""} placeholder="e.g. NC-K001" required maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" /><small className="muted caption">A unique code for this product.</small></label>
            </div>
            <label>Full product description<textarea rows={4} maxLength={10000} value={details.description} onChange={event => change("description", event.target.value)} placeholder="Describe the fabric, fit, finish and what is included." /></label>
            <details className="product-composer-inline-details"><summary>Specifications &amp; care <ChevronDown size={16} /></summary>
              <div className="product-composer-fields"><div className="form-columns"><label>Fabric / material<input value={details.fabric} maxLength={200} onChange={event => change("fabric", event.target.value)} placeholder="e.g. Pure cotton" /></label><label>Fit<input value={details.fit} maxLength={200} onChange={event => change("fit", event.target.value)} placeholder="e.g. Regular fit" /></label></div><label>Pattern<input value={details.pattern} maxLength={200} onChange={event => change("pattern", event.target.value)} placeholder="e.g. Floral print" /></label>
                <label>Wash / care instructions<textarea rows={2} maxLength={2000} value={details.care} onChange={event => change("care", event.target.value)} placeholder="e.g. Gentle hand wash in cold water" /></label></div>
            </details>
          </fieldset>
        </section>

        <section className="card">
          <div className="product-composer-card-heading"><h2>Pricing &amp; inventory</h2><p>Prices are in Indian rupees (INR).</p></div>
          <fieldset disabled={busy} className="product-composer-fields">
            <div className="form-columns">
              <label><span>Price (INR) <span className="field-required" aria-hidden="true">*</span></span><input name="price" value={price} onChange={event => setPrice(event.target.value)} type="number" min="0" max="1000000" step="0.01" placeholder="0.00" required /></label>
              <label>MRP (INR, optional)<input type="number" min={price || "0"} max="1000000" step="0.01" placeholder="0.00" value={details.mrp ?? ""} onChange={event => change("mrp", event.target.value === "" ? null : Number(event.target.value))} /></label>
              <label>Available stock<input name="stock" type="number" min="0" max="1000000" step="1" required value={variants.length ? totalStock : stock} readOnly={variants.length > 0} onChange={event => setStock(event.target.value === "" ? "" : String(event.target.valueAsNumber))} /></label>
              <label>Low-stock alert at<input type="number" min="0" max="1000000" step="1" required value={details.lowStockThreshold} onChange={event => change("lowStockThreshold", Number(event.target.value))} /></label>
            </div>
            <p className="muted caption">{variants.length ? "Available stock is the total of your size and color options below." : "Enter how many units you can sell. Stock 0 shows the product as sold out."}</p>
          </fieldset>
        </section>

      </div>

      <div className="product-composer-sidebar">
        <section className="card">
          <div className="product-composer-card-heading"><div className="product-card-heading"><h2>Product images</h2><span className="muted caption">{details.images.length}/10</span></div><p>Your first photo appears in the product list.</p></div>
          <fieldset disabled={busy} className="product-composer-fields">
            {details.images[0] && <div className="product-cover"><img src={details.images[0].url} alt={details.images[0].alt || name || "Main product photo"} /><span className="status published">Main photo</span></div>}
            <label htmlFor={imageInputId} className="product-composer-upload" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)); }}>
              <ImagePlus size={24} /><strong>{uploading ? "Uploading photos…" : "Add product photos"}</strong><span>Drag here or <b>choose images</b></span><small>JPG, PNG or WebP · up to 5 MB each</small>
              <input id={imageInputId} aria-label="Upload product photos" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { void upload(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
            </label>
            {details.images.length > 0 && <div className="product-photo-list">{details.images.map((image, index) => <article key={image.url}>
              <img src={image.url} alt={image.alt || `Product photo ${index + 1}`} />
              <label>Photo {index + 1} alt text<input value={image.alt} placeholder={name || "Describe this photo"} maxLength={200} onChange={event => change("images", details.images.map((image, i) => i === index ? { ...image, alt: event.target.value } : image))} /></label>
              <div className="product-photo-actions"><a className="text-button" href={image.url} target="_blank" rel="noreferrer">Preview</a><button type="button" className="text-button" disabled={!index} onClick={() => change("images", [image, ...details.images.filter((_, i) => i !== index)])}>Set main</button><button type="button" className="icon-button" disabled={!index} aria-label={`Move photo ${index + 1} earlier`} onClick={() => { const images = [...details.images]; [images[index - 1], images[index]] = [images[index], images[index - 1]]; change("images", images); }}><ArrowUp size={15} /></button><button type="button" className="icon-button" disabled={index === details.images.length - 1} aria-label={`Move photo ${index + 1} later`} onClick={() => { const images = [...details.images]; [images[index + 1], images[index]] = [images[index], images[index + 1]]; change("images", images); }}><ArrowDown size={15} /></button><button type="button" className="icon-button" aria-label={`Remove photo ${index + 1}`} onClick={() => change("images", details.images.filter((_, i) => i !== index))}><Trash2 size={15} /></button></div>
            </article>)}</div>}
            {uploadError && <p className="bulk-error" role="alert">{uploadError}</p>}
          </fieldset>
        </section>
        <section className="card">
          <div className="product-composer-card-heading"><h2>Publishing</h2><p>Choose when customers can see this product.</p></div>
          <fieldset disabled={busy} className="product-composer-fields">
            <label>Status<select name="status" value={status} onChange={event => setStatus(event.target.value as "Draft" | "Published")}><option>Draft</option><option>Published</option></select><small className="muted caption">{status === "Draft" ? "Saved drafts stay hidden from customers." : "Published products appear in the customer store."}</small></label>
            {product && <label className="product-composer-check"><input name="archived" type="checkbox" defaultChecked={product.archived ?? false} />Archive product (hide from catalogue)</label>}
          </fieldset>
        </section>
      </div>
      <div className="product-composer-additional">
        <details className="card product-composer-section" open={!!product?.variants?.length}>
          <summary><span><strong>Sizes &amp; colors</strong><small>{variants.length ? `${variants.length} ${variants.length === 1 ? "option" : "options"} · ${totalStock} units in stock` : "Add options if this product comes in different sizes or colors"}</small></span><ChevronDown size={18} /></summary>
          <fieldset disabled={busy} className="product-composer-section-body">
            <p className="muted caption">Each option needs a size or color, its own SKU, price and stock.</p>
            <div className="product-option-list">{variants.map((row, index) => <section key={row.id} className="product-option">
              <div className="product-option-heading"><h3>Option {index + 1}</h3><button className="icon-button" type="button" aria-label={`Remove option ${index + 1}`} onClick={() => setVariants(current => current.filter(variant => variant.id !== row.id))}><Trash2 size={16} /></button></div>
              <div className="product-option-fields">
                {([['size', 'Size', 'e.g. M'], ['color', 'Color', 'e.g. Blue'], ['sku', 'Option SKU', 'e.g. NC-K001-M-BL']] as const).map(([key, label, placeholder]) => <label key={key}>{label}<input aria-label={`Variant ${key} ${row.id}`} required={key === "sku"} maxLength={key === "sku" ? 80 : 40} value={row[key]} placeholder={placeholder} onChange={event => updateVariant(row.id, { [key]: event.target.value })} /></label>)}
                {([['price', 'Price (INR)'], ['mrp', 'MRP (INR, optional)'], ['stock', 'Stock']] as const).map(([key, label]) => <label key={key}>{label}<input aria-label={`Variant ${key} ${row.id}`} type="number" min={key === "mrp" ? row.price : 0} max="1000000" step={key === "stock" ? "1" : "0.01"} required={key !== "mrp"} value={row[key] ?? ""} onChange={event => updateVariant(row.id, { [key]: key === "mrp" && event.target.value === "" ? null : Number(event.target.value) })} /></label>)}
              </div>
            </section>)}</div>
            <button className="button" type="button" disabled={variants.length >= 100} onClick={() => setVariants(current => [...current, { id: `PV-${crypto.randomUUID()}`, size: "", color: "", sku: "", price: Number(price) || 0, mrp: details.mrp, stock: 0 }])}><Plus size={15} />Add size / color option</button>
            {product?.variants?.length ? <p className="muted caption">Set an existing option’s stock to 0 and complete its open orders before removing it. Keep at least one option.</p> : null}
          </fieldset>
        </details>

        <details className="card product-composer-section" open={!!product?.details?.sizeChart.rows.length}>
          <summary><span><strong>Size chart</strong><small>Optional measurement guide for your customers</small></span><ChevronDown size={18} /></summary>
          <fieldset disabled={busy} className="product-composer-section-body">
            <label>Measurement unit<select value={chart.unit} onChange={event => change("sizeChart", { ...chart, unit: event.target.value as "cm" | "in" })}><option value="cm">Centimeters (cm)</option><option value="in">Inches (in)</option></select></label>
            <p className="muted caption">Use the first column for size, then measurements such as bust, waist and length.</p>
            {chart.columns.length > 0 && <div className="table-scroll"><table className="data-table product-size-table"><thead><tr>{chart.columns.map((column, index) => <th key={index}><input aria-label={`Size chart heading ${index + 1}`} required maxLength={80} value={column} onChange={event => change("sizeChart", { ...chart, columns: chart.columns.map((column, i) => i === index ? event.target.value : column) })} /><button className="text-button" type="button" onClick={() => change("sizeChart", { ...chart, columns: chart.columns.filter((_, i) => i !== index), rows: chart.rows.map(row => row.filter((_, i) => i !== index)) })}>Remove column</button></th>)}<th aria-label="Row actions" /></tr></thead>
              <tbody>{chart.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}><input aria-label={`Size chart row ${index + 1} column ${column + 1}`} maxLength={80} value={cell} onChange={event => change("sizeChart", { ...chart, rows: chart.rows.map((row, i) => i === index ? row.map((cell, j) => j === column ? event.target.value : cell) : row) })} /></td>)}<td><button className="icon-button" type="button" aria-label={`Remove size row ${index + 1}`} onClick={() => change("sizeChart", { ...chart, rows: chart.rows.filter((_, i) => i !== index) })}><Trash2 size={16} /></button></td></tr>)}</tbody></table></div>}
            <div className="heading-actions"><button className="button" type="button" disabled={chart.columns.length >= 8} onClick={() => change("sizeChart", { ...chart, columns: [...chart.columns, chart.columns.length ? `Measurement ${chart.columns.length}` : "Size"], rows: chart.rows.map(row => [...row, ""]) })}>Add column</button><button className="button" type="button" disabled={chart.columns.length < 2 || chart.rows.length >= 20} onClick={() => change("sizeChart", { ...chart, rows: [...chart.rows, chart.columns.map(() => "")] })}>Add size row</button></div>
          </fieldset>
        </details>

        <details className="card product-composer-section" open={!!(product?.details?.weightGrams || product?.details?.lengthCm || product?.details?.widthCm || product?.details?.heightCm)}>
          <summary><span><strong>Shipping &amp; parcel</strong><small>Optional weight and packed parcel dimensions</small></span><ChevronDown size={18} /></summary>
          <fieldset disabled={busy} className="product-composer-section-body">
            <div className="form-columns">{([['weightGrams', 'Weight (grams)', 100000], ['lengthCm', 'Length (cm)', 300], ['widthCm', 'Width (cm)', 300], ['heightCm', 'Height (cm)', 300]] as const).map(([key, label, max]) => <label key={key}>{label}<input type="number" min="0" max={max} step="1" required value={details[key]} onChange={event => change(key, Number(event.target.value))} /></label>)}</div>
            <p className="muted caption">Confirm the actual packed parcel measurements before dispatch.</p>
          </fieldset>
        </details>

        <details className="card product-composer-section" aria-label="Product SEO">
          <summary><span><strong>Search engine optimization (SEO)</strong><small>Optional page title, description and search preview</small></span><ChevronDown size={18} /></summary>
          <div className="product-composer-section-body"><SeoFields name={name} seo={product?.seo} kind="products" disabled={busy} /></div>
        </details>
      </div>
    </div>
    <div className="product-composer-footer"><button className="button" type="button" disabled={busy} onClick={onCancel}>Cancel</button><button className="button primary" type="submit" disabled={!catalogReady || busy}><Check size={16} />{saving ? "Saving…" : uploading ? "Uploading…" : product ? "Save changes" : "Create product"}</button></div>
  </form>;
}
