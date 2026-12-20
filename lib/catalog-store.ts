import { emptyProductDetails } from "./product-details.ts";
import type { ProductVariant, ProductDetails } from "./product-details.ts";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Pool, PoolClient } from "pg";
import { categories as defaultCategories } from "./data.ts";
import { CatalogError, catalogInput, catalogName, catalogSeo, assignCatalogSeo, catalogCollectionInput } from "./catalog.ts";
import type { CatalogSnapshot, CatalogSeo, CatalogCollection } from "./catalog.ts";
import { productImportRowLimit } from "./product-import.ts";

type Connection = DatabaseSync | PoolClient;
type Row = { details: string; archived: number; sku: string; stock: number; id: string; name: string; category: string; price_paise: number; status: "Draft" | "Published"; version: number; created_at: string; updated_at: string; sales: number };
type SeoRow = { kind: "product" | "category"; entity_id: string; title: string; description: string; slug: string; image_alt: string; version: number };
const seoFromRow = (row: SeoRow): CatalogSeo => ({ title: row.title, description: row.description, slug: row.slug, imageAlt: row.image_alt });

export class CatalogStore {
  private queue: Promise<unknown> = Promise.resolve();
  private database: DatabaseSync | Pool;
  constructor(database: DatabaseSync | Pool) { this.database = database; }

  private async query<T>(connection: Connection, sql: string, values: (string | number | null)[] = []): Promise<T[]> {
    if (connection instanceof DatabaseSync) {
      const bindings: (string | number | null)[] = [];
      const sqliteSql = sql.replace(/\$(\d+)/g, (_, index: string) => { bindings.push(values[Number(index) - 1]); return "?"; });
      return connection.prepare(sqliteSql).all(...bindings) as T[];
    }
    return (await connection.query(sql, values)).rows as T[];
  }

  private run<T>(operation: (connection: Connection) => Promise<T>, write = false): Promise<T> {
    const execute = async () => {
      const connection = this.database instanceof DatabaseSync ? this.database : await this.database.connect();
      try {
        if (write) await this.query(connection, connection instanceof DatabaseSync ? "BEGIN IMMEDIATE" : "BEGIN");
        if (write && !(connection instanceof DatabaseSync)) await this.query(connection, "SELECT pg_advisory_xact_lock(71232915)");
        const result = await operation(connection);
        if (write) await this.query(connection, "COMMIT");
        return result;
      } catch (error) {
        if (write) { try { await this.query(connection, "ROLLBACK"); } catch { /* Preserve the original error. */ } }
        if (error && typeof error === "object" && ("code" in error && error.code === "23505" || error instanceof Error && error.message.includes("UNIQUE constraint failed"))) {
          throw new CatalogError("That SKU, category, product/collection name or URL slug already exists. Refresh the catalogue and check for duplicates.", 409);
        }
        throw error;
      } finally {
        if (!(connection instanceof DatabaseSync)) connection.release();
      }
    };
    if (!(this.database instanceof DatabaseSync)) return execute();
    const result = this.queue.then(execute);
    this.queue = result.catch(() => {});
    return result;
  }

  async migrate() {
    await this.run(async (connection) => {
      await this.query(connection, `CREATE TABLE IF NOT EXISTS metusk_catalog_category (
        name TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      )`);
      await this.query(connection, `CREATE TABLE IF NOT EXISTS metusk_catalog_product (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL,
        category TEXT NOT NULL REFERENCES metusk_catalog_category(name),
        price_paise INTEGER NOT NULL CHECK(price_paise BETWEEN 0 AND 100000000),
        status TEXT NOT NULL CHECK(status IN ('Draft','Published')),
        version INTEGER NOT NULL CHECK(version > 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        created_by TEXT NOT NULL, updated_by TEXT NOT NULL, UNIQUE(name_key, category)
      )`);
      const columns = connection instanceof DatabaseSync
        ? (await this.query<{name: string}>(connection, "PRAGMA table_info(metusk_catalog_product)")).map(row => row.name)
        : (await this.query<{column_name: string}>(connection, "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='metusk_catalog_product'")).map(row => row.column_name);
      if (!columns.includes("sku")) await this.query(connection, "ALTER TABLE metusk_catalog_product ADD COLUMN sku TEXT NOT NULL DEFAULT ''");
      if (!columns.includes("stock")) await this.query(connection, "ALTER TABLE metusk_catalog_product ADD COLUMN stock INTEGER NOT NULL DEFAULT 0 CHECK(stock>=0 AND stock<=1000000)");
      if (!columns.includes("details")) await this.query(connection, "ALTER TABLE metusk_catalog_product ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
      if (!columns.includes("archived")) await this.query(connection, "ALTER TABLE metusk_catalog_product ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1))");
      await this.query(connection, `CREATE TABLE IF NOT EXISTS neha_product_variant(id TEXT PRIMARY KEY,product_id TEXT NOT NULL REFERENCES metusk_catalog_product(id),size TEXT NOT NULL,color TEXT NOT NULL,sku TEXT NOT NULL,price_paise INTEGER NOT NULL CHECK(price_paise BETWEEN 0 AND 100000000),mrp_paise INTEGER,stock INTEGER NOT NULL CHECK(stock BETWEEN 0 AND 1000000),active INTEGER NOT NULL CHECK(active IN(0,1)))`);
      await this.query(connection, "CREATE UNIQUE INDEX IF NOT EXISTS neha_variant_sku ON neha_product_variant(lower(sku))");
      await this.query(connection, "CREATE INDEX IF NOT EXISTS neha_variant_product ON neha_product_variant(product_id)");
      // shortcut: bounded normalized photos live in the database; move media to object storage before a large catalogue.
      await this.query(connection, "CREATE TABLE IF NOT EXISTS neha_product_image(id TEXT PRIMARY KEY,data TEXT NOT NULL,created_at TEXT NOT NULL)");
      await this.query(connection, `CREATE TABLE IF NOT EXISTS neha_collection (
        id TEXT PRIMARY KEY, name_key TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE,
        rank INTEGER NOT NULL CHECK(rank BETWEEN 0 AND 1000000), details TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version > 0), updated_at TEXT NOT NULL,
        created_by TEXT NOT NULL, updated_by TEXT NOT NULL
      )`);
      await this.query(connection, "UPDATE metusk_catalog_product SET sku=id WHERE sku=''");
      await this.query(connection, "CREATE UNIQUE INDEX IF NOT EXISTS metusk_catalog_sku ON metusk_catalog_product(lower(sku))");
      await this.query(connection, "CREATE INDEX IF NOT EXISTS metusk_catalog_product_category ON metusk_catalog_product(category)");
      await this.query(connection, "CREATE TABLE IF NOT EXISTS metusk_catalog_sales(product_id TEXT PRIMARY KEY REFERENCES metusk_catalog_product(id),sales INTEGER NOT NULL CHECK(sales>=0))");
      await this.query(connection, `CREATE TABLE IF NOT EXISTS metusk_catalog_seo (
        kind TEXT NOT NULL CHECK(kind IN ('product','category')), entity_id TEXT NOT NULL,
        title TEXT NOT NULL, description TEXT NOT NULL, slug TEXT NOT NULL, image_alt TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version > 0), PRIMARY KEY(kind,entity_id), UNIQUE(kind,slug)
      )`);
      for (const name of defaultCategories) {
        await this.query(connection, "INSERT INTO metusk_catalog_category(name, name_key, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [name, name.toLowerCase(), new Date().toISOString()]);
      }
      for (const kind of ["product", "category"] as const) {
        const existing = await this.query<SeoRow>(connection, "SELECT * FROM metusk_catalog_seo WHERE kind=$1", [kind]);
        const used = new Set(existing.map(row => row.slug)), ids = new Set(existing.map(row => row.entity_id));
        const entities = kind === "product" ? await this.query<{ id: string; name: string }>(connection, "SELECT id,name FROM metusk_catalog_product ORDER BY id") : (await this.categoryNames(connection)).map(name => ({ id: name, name }));
        for (const entity of entities) if (!ids.has(entity.id)) await this.writeSeo(connection, kind, entity.id, assignCatalogSeo(undefined, entity.name, used));
      }
    }, true);
  }

  private async writeSeo(connection: Connection, kind: "product" | "category", id: string, seo: CatalogSeo) {
    await this.query(connection, `INSERT INTO metusk_catalog_seo(kind,entity_id,title,description,slug,image_alt,version) VALUES ($1,$2,$3,$4,$5,$6,1)
      ON CONFLICT(kind,entity_id) DO UPDATE SET title=$3,description=$4,slug=$5,image_alt=$6,version=metusk_catalog_seo.version+1`, [kind, id, seo.title, seo.description, seo.slug, seo.imageAlt]);
  }

  private async categoryNames(connection: Connection) {
    return (await this.query<{ name: string }>(connection, "SELECT name FROM metusk_catalog_category ORDER BY created_at, name")).map((row) => row.name);
  }

  async categories() { return this.run((connection) => this.categoryNames(connection)); }

  async collections(): Promise<CatalogCollection[]> {
    return this.run(async connection => {
      const rows = await this.query<{ id: string; details: string; version: number; updatedAt: string }>(connection, 'SELECT id,details,version,updated_at AS "updatedAt" FROM neha_collection ORDER BY rank,name_key,id');
      return rows.map(({ details, ...row }) => ({ ...JSON.parse(details), ...row }));
    });
  }

  async saveCollection(value: unknown, actorId: string, id?: string) {
    const input = catalogCollectionInput(value);
    const version = (value as Record<string, unknown>).version;
    if (id !== undefined && (!/^[\w-]{1,100}$/.test(id) || !Number.isSafeInteger(version) || Number(version) < 1)) throw new CatalogError("Reload the collection before saving changes.");
    await this.run(async connection => {
      const products = new Set((await this.query<{ id: string }>(connection, "SELECT id FROM metusk_catalog_product")).map(row => row.id));
      if (input.productIds.some(id => !products.has(id))) throw new CatalogError("A selected product no longer exists. Reload the catalogue.");
      if (input.image && !(await this.query(connection, "SELECT id FROM neha_product_image WHERE id=$1", [input.image.split("/").at(-1)!])).length) throw new CatalogError("The collection image is missing. Upload it again.");
      const now = new Date().toISOString(), details = JSON.stringify(input);
      if (id === undefined) {
        await this.query(connection, "INSERT INTO neha_collection(id,name_key,slug,rank,details,version,updated_at,created_by,updated_by) VALUES($1,$2,$3,$4,$5,1,$6,$7,$7)", [`COL-${randomUUID()}`, input.name.toLowerCase(), input.slug, input.rank, details, now, actorId]);
      } else {
        const updated = await this.query(connection, "UPDATE neha_collection SET name_key=$1,slug=$2,rank=$3,details=$4,version=version+1,updated_at=$5,updated_by=$6 WHERE id=$7 AND version=$8 RETURNING id", [input.name.toLowerCase(), input.slug, input.rank, details, now, actorId, id, Number(version)]);
        if (!updated.length) throw new CatalogError("This collection changed or no longer exists. Reload collections before editing again.", 409);
      }
    }, true);
  }

  async snapshot(): Promise<CatalogSnapshot> {
    return this.run(async (connection) => {
      // shortcut: existing screens filter the full catalogue locally; move filtering/pagination to the API before 5,000 products.
      const rows = await this.query<Row>(connection, "SELECT p.*,COALESCE(s.sales,0) AS sales FROM metusk_catalog_product p LEFT JOIN metusk_catalog_sales s ON s.product_id=p.id ORDER BY p.created_at DESC,p.id");
      const variants = await this.query<ProductVariant & {product_id:string}>(connection, 'SELECT id,product_id,size,color,sku,price_paise AS price,mrp_paise AS mrp,stock FROM neha_product_variant WHERE active=1 ORDER BY id');
      const categories = await this.categoryNames(connection);
      const seo = await this.query<SeoRow>(connection, "SELECT * FROM metusk_catalog_seo");
      const productSeo = new Map(seo.filter(row => row.kind === "product").map(row => [row.entity_id, seoFromRow(row)]));
      const categorySeo = Object.fromEntries(seo.filter(row => row.kind === "category").map(row => [row.entity_id, { ...seoFromRow(row), version: row.version }]));
      return { source: "database", categories, categorySeo, products: rows.map((row) => ({
        details: {...emptyProductDetails,...JSON.parse(row.details)} as ProductDetails, archived: !!row.archived,
        variants: variants.filter(variant=>variant.product_id===row.id).map(({product_id:_id,...variant})=>({...variant,price:variant.price/100,mrp:variant.mrp===null?null:variant.mrp/100})),
        id: row.id, sku: row.sku, stock: row.stock, name: row.name, category: row.category, price: row.price_paise / 100, status: row.status,
        sales: row.sales, color: ["blue", "purple", "green", "pink"][Math.max(0, categories.indexOf(row.category)) % 4],
        version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
        seo: productSeo.get(row.id),
      })) };
    });
  }

  async addCategory(value: unknown, seoValue?: unknown) {
    const name = catalogName(value, "category name", 80);
    if (name.toLowerCase() === "all") throw new CatalogError("All is reserved for catalogue filters. Choose a different category name.");
    await this.run(async connection => {
      const rows = await this.query<{ slug: string }>(connection, "SELECT slug FROM metusk_catalog_seo WHERE kind='category'");
      const seo = assignCatalogSeo(seoValue === undefined ? undefined : catalogSeo(seoValue, name), name, new Set(rows.map(row => row.slug)));
      await this.query(connection, "INSERT INTO metusk_catalog_category(name,name_key,created_at) VALUES ($1,$2,$3)", [name, name.toLowerCase(), new Date().toISOString()]);
      await this.writeSeo(connection, "category", name, seo);
    }, true);
  }

  async updateCategorySeo(value: unknown) {
    if (!value || typeof value !== "object") throw new CatalogError("Choose a category to edit.");
    const input = value as Record<string, unknown>, name = catalogName(input.name, "category name", 80);
    if (!Number.isSafeInteger(input.version) || Number(input.version) < 1 || input.seo === undefined) throw new CatalogError("Reload the category before saving SEO changes.");
    const seo = catalogSeo(input.seo, name);
    await this.run(async connection => {
      const rows = await this.query(connection, `UPDATE metusk_catalog_seo SET title=$1,description=$2,slug=$3,image_alt=$4,version=version+1
        WHERE kind='category' AND entity_id=$5 AND version=$6 RETURNING entity_id`, [seo.title, seo.description, seo.slug, seo.imageAlt, name, Number(input.version)]);
      if (!rows.length) throw new CatalogError("This category changed or no longer exists. Reload the catalogue before editing again.", 409);
    }, true);
  }

  async create(inputs: unknown, actorId: string) {
    if (!Array.isArray(inputs) || !inputs.length || inputs.length > productImportRowLimit) throw new CatalogError(`Add 1–${productImportRowLimit} products at a time.`);
    await this.run(async (connection) => {
      const categories = await this.categoryNames(connection);
      const products = inputs.map((input) => catalogInput(input, categories));
      const rows = await this.query<{ slug: string }>(connection, "SELECT slug FROM metusk_catalog_seo WHERE kind='product'");
      const used = new Set(rows.map(row => row.slug));
      const now = new Date().toISOString();
      for (const product of products) {
        const id = `MT-${randomUUID()}`, seo = assignCatalogSeo(product.seo, product.name, used);
        await this.query(connection, `INSERT INTO metusk_catalog_product(id,name,name_key,category,price_paise,status,version,created_at,updated_at,created_by,updated_by,sku,stock)
          VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7,$8,$8,$9,$10)`,
        [id, product.name, product.name.toLowerCase(), product.category, product.pricePaise, product.status, now, actorId, product.sku ?? id, product.stock ?? 0]);
        await this.writeSeo(connection, "product", id, seo);
        await this.writeDetails(connection,id,product);
        await this.checkSkus(connection,id);
      }
    }, true);
  }

  async update(id: string, value: unknown, actorId: string) {
    if (!/^[\w-]{1,100}$/.test(id)) throw new CatalogError("Choose a valid product.");
    const version = value && typeof value === "object" && "version" in value ? value.version : undefined;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) throw new CatalogError("Refresh the product before saving changes.");
    await this.run(async (connection) => {
      const product = catalogInput(value, await this.categoryNames(connection));
      const existing = await this.query(connection, "SELECT id FROM metusk_catalog_product WHERE id=$1", [id]);
      if (!existing.length) throw new CatalogError("Product not found.", 404);
      const updated = await this.query(connection, `UPDATE metusk_catalog_product SET name=$1,name_key=$2,category=$3,price_paise=$4,status=$5,
        version=version+1,updated_at=$6,updated_by=$7,sku=COALESCE($10,sku),stock=COALESCE($11,stock) WHERE id=$8 AND version=$9 RETURNING id`,
      [product.name, product.name.toLowerCase(), product.category, product.pricePaise, product.status, new Date().toISOString(), actorId, id, version, product.sku ?? null, product.stock ?? null]);
      if (!updated.length) throw new CatalogError("This product changed in another session. Refresh the catalogue before editing again.", 409);
      if (product.seo) await this.writeSeo(connection, "product", id, product.seo);
      await this.writeDetails(connection,id,product);
      await this.checkSkus(connection,id);
    }, true);
  }
  private async checkSkus(c: Connection, id: string) {
    const duplicates=await this.query(c, `SELECT p.id FROM metusk_catalog_product p JOIN neha_product_variant v ON lower(v.sku)=lower(p.sku) WHERE p.id=$1 OR v.product_id=$1`,[id]);
    if(duplicates.length) throw new CatalogError("Product and variant SKUs must be globally unique.",409);
  }
  private async writeDetails(c: Connection, id: string, input: ReturnType<typeof catalogInput>) {
    if(input.details) {
      for(const image of input.details.images) { const found=await this.query(c,"SELECT id FROM neha_product_image WHERE id=$1",[image.url.split("/").at(-1)!]); if(!found.length) throw new CatalogError("A product image is missing. Upload it again."); }
      await this.query(c,"UPDATE metusk_catalog_product SET details=$1 WHERE id=$2",[JSON.stringify(input.details),id]);
    }
    if(input.archived!==undefined) await this.query(c,"UPDATE metusk_catalog_product SET archived=$1 WHERE id=$2",[input.archived?1:0,id]);
    if(input.variants!==undefined) {
      const before=await this.query<{id:string;active:number}>(c,"SELECT id,active FROM neha_product_variant WHERE product_id=$1",[id]);
      if(before.some(row=>row.active) && !input.variants.length) throw new CatalogError("Keep at least one variant once variants are enabled. Archive the product to stop sales.");
      const removed = before.filter(row => row.active && !input.variants!.some(variant => variant.id === row.id));
      const table = await this.query<{name:string}>(c, c instanceof DatabaseSync
        ? "SELECT name FROM sqlite_master WHERE type='table' AND name='neha_order'"
        : "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='neha_order'");
      const enablingVariants = !before.some(row => row.active) && input.variants.length > 0;
      if (table.length && (enablingVariants || removed.length)) {
        const orders = await this.query<{items:string}>(c, "SELECT items FROM neha_order WHERE status NOT IN('Delivered','Cancelled')");
        const hasOpenOrder = orders.some(order =>
          (JSON.parse(order.items) as {productId:string;variantId?:string}[]).some(item =>
            item.productId === id && (enablingVariants && !item.variantId || removed.some(row => row.id === item.variantId))));
        if (hasOpenOrder) throw new CatalogError("Fulfill or cancel open orders before enabling variants or removing their options.",409);
      }
      for (const row of removed) {
        const [variant] = await this.query<{stock:number}>(c, "SELECT stock FROM neha_product_variant WHERE id=$1", [row.id]);
        if (variant.stock > 0) throw new CatalogError("Set a variant's stock to zero and save before removing it.",409);
      }
      await this.query(c,"UPDATE neha_product_variant SET active=0 WHERE product_id=$1",[id]);
      for(const variant of input.variants) {
        const other=await this.query(c,"SELECT id FROM neha_product_variant WHERE id=$1 AND product_id<>$2",[variant.id,id]);
        if(other.length) throw new CatalogError("This variant belongs to another product.",409);
        await this.query(c,`INSERT INTO neha_product_variant(id,product_id,size,color,sku,price_paise,mrp_paise,stock,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1) ON CONFLICT(id) DO UPDATE SET size=$3,color=$4,sku=$5,price_paise=$6,mrp_paise=$7,stock=$8,active=1`,[variant.id,id,variant.size,variant.color,variant.sku,Math.round(variant.price*100),variant.mrp===null?null:Math.round(variant.mrp*100),variant.stock]);
      }
    }
    const [aggregate]=await this.query<{n:number;stock:number|null}>(c,"SELECT COUNT(*) AS n,SUM(stock) AS stock FROM neha_product_variant WHERE product_id=$1 AND active=1",[id]);
    if(Number(aggregate.n)>0) await this.query(c,"UPDATE metusk_catalog_product SET stock=$1 WHERE id=$2",[Number(aggregate.stock),id]);
  }
  async addImage(data: string) {
    const id=randomUUID(); await this.run(c=>this.query(c,"INSERT INTO neha_product_image(id,data,created_at) VALUES($1,$2,$3)",[id,data,new Date().toISOString()]),true);
    return {url:`/api/store/images/${id}`,alt:""};
  }
  async image(id: string, admin=false) {
    if(!/^[a-f0-9-]{36}$/.test(id)) throw new CatalogError("Image not found.",404);
    return this.run(async c=>{
      if(!admin) {
        const products=await this.query<{details:string}>(c,"SELECT details FROM metusk_catalog_product WHERE status='Published' AND archived=0 AND details LIKE $1",[`%${id}%`]);
        if(!products.some(row=>(JSON.parse(row.details).images??[]).some((image:{url:string})=>image.url===`/api/store/images/${id}`))) throw new CatalogError("Image not found.",404);
      }
      const [image]=await this.query<{data:string}>(c,"SELECT data FROM neha_product_image WHERE id=$1",[id]);
      if(!image) throw new CatalogError("Image not found.",404);
      return image.data;
    });
  }

}
