"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Layers3, Pencil, Plus, RefreshCw, Search, Upload } from "lucide-react";
import { commerceRequest } from "../lib/commerce-client";
import { catalogCollectionInput, seoSlug } from "../lib/catalog";
import type { CatalogCollection, CatalogProduct } from "../lib/catalog";

const api = "/api/admin/collections";
type CollectionResponse = { collections: CatalogCollection[] };

export default function Collections({ products, catalogReady }: { products: CatalogProduct[]; catalogReady: boolean }) {
  const [collections, setCollections] = useState<CatalogCollection[]>([]);
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0);
  const [error, setError] = useState(""), [formError, setFormError] = useState(""), [notice, setNotice] = useState("");
  const [search, setSearch] = useState(""), [status, setStatus] = useState("All");
  const [editor, setEditor] = useState<CatalogCollection | "new" | null>(null);
  const [name, setName] = useState(""), [productSearch, setProductSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]), [image, setImage] = useState("");
  const [saving, setSaving] = useState(false), [uploading, setUploading] = useState(false);
  const busy = saving || uploading;
  const editing = editor && editor !== "new" ? editor : null;

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    commerceRequest<CollectionResponse>(api).then(data => { if (active) setCollections(data.collections); })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : "Could not load collections."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  function openEditor(collection: CatalogCollection | "new") {
    setEditor(collection); setFormError(""); setNotice(""); setProductSearch("");
    setName(collection === "new" ? "" : collection.name);
    setSelected(collection === "new" ? [] : collection.productIds);
    setImage(collection === "new" ? "" : collection.image);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function upload(file: File) {
    if (busy) return;
    setFormError("");
    if (file.size > 5 * 1024 * 1024) { setFormError("Choose a JPG, PNG or WebP image up to 5 MB."); return; }
    setUploading(true);
    try {
      const response = await fetch("/api/admin/product-images", { method: "POST", headers: { "Content-Type": file.type }, body: file });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Could not upload the collection image.");
      setImage(data.url);
    } catch (error) { setFormError(error instanceof Error ? error.message : "Could not upload the collection image."); }
    finally { setUploading(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !catalogReady) return;
    const form = new FormData(event.currentTarget);
    setSaving(true); setFormError("");
    try {
      const input = catalogCollectionInput({ ...Object.fromEntries(form), rank: Number(form.get("rank")), image, productIds: selected });
      const result = await commerceRequest<CollectionResponse>(api, { ...input, ...(editing ? { id: editing.id, version: editing.version } : {}) }, editing ? "PATCH" : "POST");
      setCollections(result.collections); setEditor(null); setSearch(""); setStatus("All");
      setNotice(`Collection ${editing ? "updated" : "created"}.`);
    } catch (error) { setFormError(error instanceof Error ? error.message : "Could not save the collection. Try again."); }
    finally { setSaving(false); }
  }

  const rows = collections.filter(collection => (status === "All" || collection.status === status) &&
    `${collection.name} ${collection.title} ${collection.subtitle} ${collection.block} ${collection.slug}`.toLowerCase().includes(search.trim().toLowerCase()));
  const productRows = products.filter(product => `${product.name} ${product.sku ?? ""} ${product.category}`.toLowerCase().includes(productSearch.trim().toLowerCase()));

  if (editor) return <>
    <div className="page-heading"><div>
      <button className="back-button" disabled={busy} onClick={() => setEditor(null)}><ArrowLeft size={15} />Collections</button>
      <h1>{editing ? "Edit Collection" : "New Collection"}</h1>
      <p>Choose the content and products for a section on your website.</p>
    </div></div>
    <form key={editing?.id ?? "new"} className="product-form collection-form" onSubmit={save} aria-busy={busy}>
      <fieldset className="product-form-main" disabled={busy}>
        <section className="card">
          <h2>General information</h2>
          <p className="muted caption">Set the heading, image and description customers will see.</p>
          <label>Collection name<input name="name" value={name} onChange={event => setName(event.target.value)} required maxLength={100} placeholder="e.g. New arrivals" /></label>
          <div className="form-columns">
            <label>Title<input name="title" defaultValue={editing?.title} placeholder={name || "Website section title"} maxLength={150} /></label>
            <label>Subtitle<input name="subtitle" defaultValue={editing?.subtitle} maxLength={200} placeholder="A short supporting heading" /></label>
          </div>
          <label>Description<textarea name="description" defaultValue={editing?.description} rows={4} maxLength={5000} placeholder="Describe this collection." /></label>
          <label htmlFor="collection-image">Collection image</label>
          {image && <div className="collection-image"><img src={image} alt="Collection preview" /><button type="button" className="button" onClick={() => setImage("")}>Remove image</button></div>}
          <label className="product-image-drop"><Upload size={20} /><span>{uploading ? "Uploading image…" : "Upload collection image"}</span><input id="collection-image" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload collection image" onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ""; }} /><small className="muted">JPG, PNG or WebP · up to 5 MB</small></label>
          <label>Image alt text<input name="imageAlt" defaultValue={editing?.imageAlt} placeholder={name || "Describe the collection image"} maxLength={200} /></label>
        </section>
        <section className="card">
          <h2>SEO &amp; links</h2>
          <label>URL slug<input name="slug" defaultValue={editing?.slug} placeholder={seoSlug(name || "new-arrivals")} maxLength={120} autoCapitalize="none" spellCheck={false} /></label>
          <p className="muted caption">Leave blank to use the collection name.</p>
          <label>Collection block<input name="block" defaultValue={editing?.block} maxLength={100} placeholder="e.g. homepage-new-arrivals" /></label>
          <p className="muted caption">The section identifier used to place this collection on your website.</p>
          <label>Collection link<input name="link" defaultValue={editing?.link} maxLength={500} placeholder="e.g. /collections/new-arrivals" /></label>
        </section>
        <section className="card">
          <h2>Products <span className="muted">({selected.length})</span></h2>
          <p className="muted caption">A product can belong to more than one collection.</p>
          <label className="search-field"><Search size={17} /><input aria-label="Search collection products" placeholder="Search by product, SKU or category…" value={productSearch} onChange={event => setProductSearch(event.target.value)} /></label>
          <div className="collection-products">
            {productRows.map(product => <label key={product.id} className="collection-product">
              <input type="checkbox" checked={selected.includes(product.id)} onChange={event => setSelected(event.target.checked ? [...selected, product.id] : selected.filter(id => id !== product.id))} />
              <span><strong>{product.name}</strong><small>{product.sku} · {product.category}{product.archived ? " · Archived" : ` · ${product.status}`}</small></span>
            </label>)}
            {!productRows.length && <p className="muted">{products.length ? "No products match your search." : "Add products to your catalogue to include them here."}</p>}
          </div>
        </section>
      </fieldset>
      <section className="card">
        <h2>Publishing</h2>
        <fieldset disabled={busy}>
          <label>Status<select name="status" defaultValue={editing?.status ?? "Draft"}><option>Draft</option><option>Published</option></select></label>
          <p className="muted caption">Published collections are ready to use when your website is connected.</p>
          <label>Rank<input name="rank" type="number" min="0" max="1000000" step="1" defaultValue={editing?.rank ?? 0} required /></label>
          <p className="muted caption">Lower numbers appear first.</p>
        </fieldset>
        {formError && <p className="bulk-error" role="alert">{formError}</p>}
        <div className="form-actions"><button className="button" type="button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button><button className="button primary" type="submit" disabled={busy || !catalogReady}>{saving ? "Saving…" : "Save collection"}</button></div>
      </section>
    </form>
  </>;

  return <>
    <div className="page-heading"><div><div className="breadcrumb">Products</div><h1>Collections</h1><p>Manage the product sections and collections for your website.</p></div>
      <div className="heading-actions"><button className="button" disabled={loading} onClick={() => setReload(value => value + 1)}><RefreshCw size={16} />Refresh</button><button className="button primary" disabled={loading || !!error || !catalogReady} onClick={() => openEditor("new")}><Plus size={16} />Add collection</button></div>
    </div>
    {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" onClick={() => setReload(value => value + 1)}>Reload collections</button></div>}
    {notice && <p className="payment-action-note" role="status">{notice}</p>}
    <section className="card list-card" aria-label="Collections">
      <div className="tabs">{["All", "Published", "Draft"].map(tab => <button key={tab} className={status === tab ? "selected" : ""} aria-pressed={status === tab} onClick={() => setStatus(tab)}>{tab} <span>{collections.filter(collection => tab === "All" || collection.status === tab).length}</span></button>)}</div>
      <div className="list-toolbar"><label className="search-field"><Search size={17} /><input aria-label="Search collections" placeholder="Search collections…" value={search} onChange={event => setSearch(event.target.value)} /></label><span className="muted caption">{rows.length} {rows.length === 1 ? "collection" : "collections"}</span></div>
      {loading ? <div className="empty-state" role="status">Loading collections…</div> : !error && <>
        <div className="table-scroll"><table className="data-table"><thead><tr>{["Collection name", "Title", "Subtitle", "Collection block", "Collection link", "Products", "Rank", "Status", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map(collection => <tr key={collection.id}>
            <td><div className="product-cell">{collection.image ? <img className="product-list-image" src={collection.image} alt={collection.imageAlt} /> : <Layers3 size={24} className="muted" />}<button className="text-button semibold" disabled={!catalogReady} onClick={() => openEditor(collection)}>{collection.name}<small>/{collection.slug}</small></button></div></td>
            <td>{collection.title}</td><td>{collection.subtitle || "—"}</td><td>{collection.block || "—"}</td><td>{collection.link || "—"}</td><td>{collection.productIds.length}</td><td>{collection.rank}</td>
            <td><span className={`status ${collection.status.toLowerCase()}`}>{collection.status}</span></td>
            <td><button className="icon-button" aria-label={`Edit ${collection.name}`} disabled={!catalogReady} onClick={() => openEditor(collection)}><Pencil size={16} /></button></td>
          </tr>)}</tbody></table></div>
        {!rows.length && <div className="empty-state"><Layers3 size={32} /><h3>{collections.length ? "No collections found" : "Create your first collection"}</h3><p>{collections.length ? "Try another search or status filter." : "Group products into website sections such as New arrivals or Best sellers."}</p>{!collections.length && <button className="button primary" disabled={!catalogReady} onClick={() => openEditor("new")}><Plus size={16} />Add collection</button>}</div>}
      </>}
    </section>
  </>;
}
