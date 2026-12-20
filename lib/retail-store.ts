import { emptyProductDetails } from "./product-details.ts";
import type { ProductVariant } from "./product-details.ts";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { CommerceError, identifier, object, text } from "./commerce.ts";
import type { CommerceActor } from "./commerce.ts";
import { query } from "./commerce-db.ts";
import type { CommerceDatabase, Connection } from "./commerce-db.ts";
import { cartLineKey, cartLines, deliveryAddress, emptyShipment, emptyShipping, paise, shipmentInput, validateTransition } from "./retail.ts";
import type { CartLine, RetailItem, RetailOrder, RetailProduct, ShippingSettings } from "./retail.ts";

type OrderRow = { id: string; customer_id: string; customer_name: string; email: string; address: string; items: string; subtotal_paise: number; shipping_paise: number; total_paise: number; status: RetailOrder["status"]; payment_status: RetailOrder["paymentStatus"]; payment_reference: string; shipment: string; history: string; created_at: string; updated_at: string; version: number; request_key: string; request_hash: string };
function orderView(row: OrderRow): RetailOrder {
  return { id: row.id, customerId: row.customer_id, customerName: row.customer_name, email: row.email, address: JSON.parse(row.address), items: JSON.parse(row.items), subtotalPaise: row.subtotal_paise, shippingPaise: row.shipping_paise, totalPaise: row.total_paise, status: row.status, paymentStatus: row.payment_status, paymentReference: row.payment_reference, shipment: JSON.parse(row.shipment), history: JSON.parse(row.history), createdAt: row.created_at, updatedAt: row.updated_at, version: row.version };
}
export class RetailStore {
  readonly db: CommerceDatabase;
  constructor(db: CommerceDatabase) { this.db = db; }
  async migrate() {
    await this.db.run(async c => {
      await query(c, "CREATE TABLE IF NOT EXISTS neha_shipping(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL,version INTEGER NOT NULL)");
      await query(c, "INSERT INTO neha_shipping(id,data,version) VALUES(1,$1,1) ON CONFLICT DO NOTHING", [JSON.stringify(emptyShipping)]);
      await query(c, "CREATE TABLE IF NOT EXISTS neha_cart(user_id TEXT PRIMARY KEY,data TEXT NOT NULL,updated_at TEXT NOT NULL)");
      await query(c, `CREATE TABLE IF NOT EXISTS neha_order(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES metusk_customer(id),customer_name TEXT NOT NULL,email TEXT NOT NULL,address TEXT NOT NULL,items TEXT NOT NULL,subtotal_paise INTEGER NOT NULL CHECK(subtotal_paise>=0),shipping_paise INTEGER NOT NULL CHECK(shipping_paise>=0),total_paise INTEGER NOT NULL CHECK(total_paise>=0 AND total_paise<=100000000),status TEXT NOT NULL,payment_status TEXT NOT NULL CHECK(payment_status IN('Pending','Paid')),payment_reference TEXT NOT NULL DEFAULT '',paid_at TEXT,awb TEXT NOT NULL DEFAULT '',shipment TEXT NOT NULL,history TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,request_key TEXT NOT NULL UNIQUE,request_hash TEXT NOT NULL)`);
      const columns = c instanceof DatabaseSync
        ? (await query<{name:string}>(c, "PRAGMA table_info(neha_order)")).map(row => row.name)
        : (await query<{column_name:string}>(c, "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='neha_order'")).map(row => row.column_name);
      if (!columns.includes("paid_at")) await query(c, "ALTER TABLE neha_order ADD COLUMN paid_at TEXT");
      for (const row of await query<{id:string;history:string}>(c, "SELECT id,history FROM neha_order WHERE payment_status='Paid' AND paid_at IS NULL")) {
        const payment = (JSON.parse(row.history) as {at:string;detail:string}[]).find(event => event.detail === "Offline payment recorded by admin.");
        if (payment) await query(c, "UPDATE neha_order SET paid_at=$1 WHERE id=$2", [payment.at, row.id]);
      }
      await query(c, "CREATE INDEX IF NOT EXISTS neha_order_customer ON neha_order(customer_id,created_at)");
      await query(c, "CREATE UNIQUE INDEX IF NOT EXISTS neha_shipment_awb ON neha_order(lower(awb)) WHERE awb<>''");
    }, true);
  }
  async products(includeHidden=false): Promise<RetailProduct[]> {
    return this.db.run(async c=>{
      const products=await query<RetailProduct & {details:string;seo_title:string;seo_description:string;seo_alt:string}>(c, `SELECT p.id,p.name,p.category,p.sku,p.stock,p.price_paise AS "pricePaise",p.status,p.archived,p.details,s.slug,s.title AS seo_title,s.description AS seo_description,s.image_alt AS seo_alt FROM metusk_catalog_product p JOIN metusk_catalog_seo s ON s.entity_id=p.id AND s.kind='product' ${includeHidden ? "" : "WHERE p.status='Published' AND p.archived=0"} ORDER BY p.name,p.id`);
      const variants=await query<ProductVariant & {product_id:string}>(c,'SELECT id,product_id,size,color,sku,stock,price_paise AS price,mrp_paise AS mrp FROM neha_product_variant WHERE active=1 ORDER BY id');
      return products.map(({seo_title,seo_description,seo_alt,...product})=>({...product,seo:{title:seo_title,description:seo_description,slug:product.slug,imageAlt:seo_alt},archived:!!product.archived,details:{...emptyProductDetails,...JSON.parse(product.details)},variants:variants.filter(variant=>variant.product_id===product.id).map(({product_id:_id,...variant})=>({...variant,price:variant.price/100,mrp:variant.mrp===null?null:variant.mrp/100}))}));
    });
  }
  async product(idOrSlug: string, includeHidden=false) {
    const product=(await this.products(includeHidden)).find(product=>product.id===idOrSlug || product.slug===idOrSlug);
    if(!product) throw new CommerceError("Product not found.",404);
    return product;
  }
  private async settings(c: Connection): Promise<ShippingSettings> {
    const [row] = await query<{data: string; version: number}>(c, "SELECT data,version FROM neha_shipping WHERE id=1");
    if (!row) throw new CommerceError("Run backend:setup to prepare physical orders.", 503);
    return { ...JSON.parse(row.data), version: row.version };
  }
  shipping() { return this.db.run(c => this.settings(c)); }
  async saveShipping(value: unknown, actor: CommerceActor) {
    const input = object(value), pickup = deliveryAddress({ name: input.pickupName, phone: input.pickupPhone, line1: input.pickupAddress, city: "Pickup", state: "India", pin: input.pickupPin });
    const data = { configured: true, flatPaise: paise(input.flatCharge, "Shipping charge"), freeAbovePaise: input.freeAbove === "" || input.freeAbove === null ? null : paise(input.freeAbove, "Free-delivery threshold"), pickupName: pickup.name, pickupPhone: pickup.phone, pickupAddress: pickup.line1, pickupPin: pickup.pin };
    return this.db.run(async c => {
      const updated = await query(c, "UPDATE neha_shipping SET data=$1,version=version+1 WHERE id=1 AND version=$2 RETURNING id", [JSON.stringify(data), Number(input.version)]);
      if (!updated.length) throw new CommerceError("Shipping settings changed. Reload before saving.", 409);
      await this.audit(c, actor.id, "shipping.settings_saved", "settings");
      return this.settings(c);
    }, true);
  }
  private async audit(c: Connection, actor: string, action: string, target: string) {
    await query(c, "INSERT INTO metusk_commerce_audit(id,actor_id,action,target_id,detail,created_at) VALUES($1,$2,$3,$4,'',$5)", [randomUUID(), actor, action, target, new Date().toISOString()]);
  }
  private async quote(c: Connection, lines: CartLine[], requireStock: boolean) {
    const items: (RetailItem & {stock:number;available:boolean;parcel:{weightGrams:number;lengthCm:number;widthCm:number;heightCm:number}})[] = [];
    for (const line of lines) {
      const [product]=await query<{name:string;sku:string;stock:number;status:string;price_paise:number;archived:number;details:string}>(c,"SELECT name,sku,stock,status,price_paise,archived,details FROM metusk_catalog_product WHERE id=$1",[line.productId]);
      const variants=await query<{id:string;size:string;color:string;sku:string;stock:number;price_paise:number}>(c,"SELECT * FROM neha_product_variant WHERE product_id=$1 AND active=1",[line.productId]);
      const variant=line.variantId ? variants.find(variant=>variant.id===line.variantId) : undefined;
      const chosen=variants.length ? variant : line.variantId ? undefined : product;
      const available=!!product && !product.archived && product.status==="Published" && !!chosen && chosen.stock>=line.quantity;
      if(requireStock && !available) throw new CommerceError(`${product?.name??"Product"} is unavailable or does not have enough stock. Choose an available size/color and refresh your cart.`,409);
      const details={...emptyProductDetails,...JSON.parse(product?.details??"{}")};
      items.push({...line,name:(product?.name??"Unavailable product")+(variant?` · ${[variant.size,variant.color].filter(Boolean).join(" / ")}`:""),sku:chosen?.sku??"",unitPaise:chosen?.price_paise??0,stock:chosen?.stock??0,available,parcel:{weightGrams:details.weightGrams,lengthCm:details.lengthCm,widthCm:details.widthCm,heightCm:details.heightCm}});
    }
    const subtotalPaise = items.reduce((sum, item) => sum + item.unitPaise * item.quantity, 0), settings = await this.settings(c);
    const shippingPaise = !items.length || settings.freeAbovePaise !== null && subtotalPaise >= settings.freeAbovePaise ? 0 : settings.flatPaise;
    if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise + shippingPaise > 100000000) throw new CommerceError("Order total must be at most INR 1000000.");
    return { items, subtotalPaise, shippingPaise, totalPaise: subtotalPaise + shippingPaise, shippingConfigured: settings.configured };
  }
  async cart(userId: string) {
    return this.db.run(async c => {
      const [row] = await query<{data: string}>(c, "SELECT data FROM neha_cart WHERE user_id=$1", [userId]);
      return this.quote(c, row ? cartLines(JSON.parse(row.data)) : [], false);
    });
  }
  async saveCart(userId: string, value: unknown) {
    const lines = cartLines(object(value).items);
    return this.db.run(async c => {
      const result = await this.quote(c, lines, false);
      await query(c, "INSERT INTO neha_cart(user_id,data,updated_at) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET data=$2,updated_at=$3", [userId, JSON.stringify(lines), new Date().toISOString()]);
      return result;
    }, true);
  }
  async orders(userId?: string): Promise<RetailOrder[]> {
    return this.db.run(async c => {
      // shortcut: bounded lists cover the initial store; add cursor pagination before exceeding 5000 orders.
      const rows = await query<OrderRow>(c, `SELECT o.* FROM neha_order o${userId ? " JOIN metusk_customer c ON c.id=o.customer_id WHERE c.user_id=$1" : ""} ORDER BY o.created_at DESC,o.id LIMIT 5000`, userId ? [userId] : []);
      return rows.map(orderView);
    });
  }
  async order(id: string, userId?: string): Promise<RetailOrder> {
    identifier(id, "order");
    return this.db.run(async c => {
      const [row] = await query<OrderRow>(c, `SELECT o.* FROM neha_order o${userId ? " JOIN metusk_customer c ON c.id=o.customer_id" : ""} WHERE o.id=$1${userId ? " AND c.user_id=$2" : ""}`, userId ? [id,userId] : [id]);
      if (!row) throw new CommerceError("Order not found.",404);
      return orderView(row);
    });
  }
  async createOrder(value: unknown, actor: CommerceActor & {emailVerified?: boolean}, admin = false) {
    const input = object(value), address = deliveryAddress(input.address), requestKey = `${actor.id}:${identifier(input.requestId, "request ID")}`;
    const lines = cartLines(input.items);
    if (!lines.length) throw new CommerceError("Add at least one product to the order.");
    const customerIdInput = admin ? identifier(input.customerId, "customer") : null;
    const hash = createHash("sha256").update(JSON.stringify({address, lines: [...lines].sort((a,b) => cartLineKey(a).localeCompare(cartLineKey(b))), customerIdInput})).digest("hex");
    return this.db.run(async c => {
      const [existing] = await query<OrderRow>(c, "SELECT * FROM neha_order WHERE request_key=$1", [requestKey]);
      if (existing) { if (existing.request_hash !== hash) throw new CommerceError("This request ID was already used for different order details.", 409); return orderView(existing); }
      const settings = await this.settings(c);
      if (!settings.configured) throw new CommerceError("The store must configure shipping before accepting orders.", 503);
      let [customer] = await query<{id: string; name: string; email: string; user_id: string | null}>(c, admin ? "SELECT id,name,email,user_id FROM metusk_customer WHERE id=$1" : "SELECT id,name,email,user_id FROM metusk_customer WHERE user_id=$1", [customerIdInput ?? actor.id]);
      if (admin && !customer) throw new CommerceError("Choose an existing customer.", 404);
      if (!customer) {
        const [emailMatch] = await query<{id: string; name: string; email: string; user_id: string | null}>(c, "SELECT id,name,email,user_id FROM metusk_customer WHERE email=$1", [actor.email.toLowerCase()]);
        if (emailMatch) {
          if (emailMatch.user_id && emailMatch.user_id !== actor.id || !actor.emailVerified) throw new CommerceError("Verify your email before linking the existing customer account.", 403);
          await query(c, "UPDATE metusk_customer SET user_id=$1 WHERE id=$2", [actor.id, emailMatch.id]); customer = emailMatch;
        } else {
          customer = { id: `CUS-${randomUUID()}`, name: actor.name, email: actor.email.toLowerCase(), user_id: actor.id };
          await query(c, "INSERT INTO metusk_customer(id,user_id,name,email,country,created_at,profile,version) VALUES($1,$2,$3,$4,'India',$5,$6,1)", [customer.id, actor.id, actor.name, customer.email, new Date().toISOString(), JSON.stringify({notes: [], deletedDocumentIds: [], dealStages: {}, renewalDate: null})]);
        }
      }
      const quote = await this.quote(c, lines, true);
      if (input.expectedTotalPaise !== undefined && input.expectedTotalPaise !== quote.totalPaise) throw new CommerceError("Prices or shipping charges changed. Update your cart and review the total.", 409);
      // shortcut: submitted orders reserve stock until confirmed/cancelled; add timed expiry when online checkout is connected.
      for (const line of lines) {
        const updated=line.variantId
          ? await query(c,"UPDATE neha_product_variant SET stock=stock-$1 WHERE id=$2 AND product_id=$3 AND active=1 AND stock>=$1 RETURNING id",[line.quantity,line.variantId,line.productId])
          : await query(c,"UPDATE metusk_catalog_product SET stock=stock-$1,version=version+1,updated_at=$2 WHERE id=$3 AND status='Published' AND archived=0 AND stock>=$1 RETURNING id",[line.quantity,new Date().toISOString(),line.productId]);
        if(!updated.length) throw new CommerceError("Stock changed. Refresh the cart before ordering.",409);
        if(line.variantId) await query(c,"UPDATE metusk_catalog_product SET stock=(SELECT COALESCE(SUM(stock),0) FROM neha_product_variant WHERE product_id=$1 AND active=1),version=version+1,updated_at=$2 WHERE id=$1",[line.productId,new Date().toISOString()]);
      }
      const id=`NC-${randomUUID()}`, now=new Date().toISOString(), items=quote.items.map(({stock:_stock,available:_available,parcel:_parcel,...item})=>item);
      const weight=quote.items.reduce((sum,item)=>sum+item.parcel.weightGrams*item.quantity,0);
      // shortcut: product measurements suggest a parcel; staff must check the actual packed dimensions before dispatch.
      const parcel={...emptyShipment,weightGrams:weight<=100000?weight:0,...Object.fromEntries(["lengthCm","widthCm","heightCm"].map(key=>[key,Math.max(0,...quote.items.map(item=>item.parcel[key as "lengthCm"]))]))};
      await query(c, `INSERT INTO neha_order(id,customer_id,customer_name,email,address,items,subtotal_paise,shipping_paise,total_paise,status,payment_status,payment_reference,shipment,history,created_at,updated_at,version,request_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'New','Pending','',$10,$11,$12,$12,1,$13,$14)`, [id, customer.id, customer.name, customer.email, JSON.stringify(address), JSON.stringify(items), quote.subtotalPaise, quote.shippingPaise, quote.totalPaise, JSON.stringify(parcel), JSON.stringify([{at: now, detail: "Customer order placed; stock reserved."}]), now, requestKey, hash]);
      if (!admin) await query(c, "DELETE FROM neha_cart WHERE user_id=$1", [actor.id]);
      await this.audit(c, actor.id, "physical.order_created", id);
      const [row] = await query<OrderRow>(c, "SELECT * FROM neha_order WHERE id=$1", [id]);
      return orderView(row);
    }, true);
  }
  async updateOrder(id: string, value: unknown, actor: CommerceActor) {
    identifier(id, "order"); const input = object(value);
    return this.db.run(async c => {
      const [row] = await query<OrderRow>(c, "SELECT * FROM neha_order WHERE id=$1", [id]);
      if (!row) throw new CommerceError("Order not found.", 404);
      if (row.version !== input.version) throw new CommerceError("This order changed. Reload it before saving.", 409);
      if (row.status === "Cancelled") throw new CommerceError("Cancelled orders cannot be changed.", 409);
      const previous = orderView(row), shipment = input.shipment === undefined ? previous.shipment : shipmentInput(input.shipment), status = input.status ?? previous.status;
      validateTransition(previous.status, status, shipment);
      let paymentStatus = previous.paymentStatus, paymentReference = previous.paymentReference;
      if (input.paymentStatus !== undefined) {
        if (input.paymentStatus !== "Paid" || previous.paymentStatus === "Paid") throw new CommerceError("Received payments cannot be reverted here. Use your payment provider's refund process.", 409);
        paymentStatus = "Paid"; paymentReference = text(input.paymentReference, "offline payment reference", 150, 3);
        for (const item of previous.items) await query(c, "INSERT INTO metusk_catalog_sales(product_id,sales) VALUES($1,$2) ON CONFLICT(product_id) DO UPDATE SET sales=metusk_catalog_sales.sales+$2", [item.productId,item.quantity]);
      }
      if (status === "Cancelled") {
        if (paymentStatus === "Paid") throw new CommerceError("Refund/reconcile the received payment before cancellation. Contact the store owner.", 409);
        for (const item of previous.items) {
          if(item.variantId) {
            await query(c,"UPDATE neha_product_variant SET stock=stock+$1 WHERE id=$2 AND product_id=$3",[item.quantity,item.variantId,item.productId]);
            await query(c,"UPDATE metusk_catalog_product SET stock=(SELECT COALESCE(SUM(stock),0) FROM neha_product_variant WHERE product_id=$1 AND active=1),version=version+1,updated_at=$2 WHERE id=$1",[item.productId,new Date().toISOString()]);
          } else await query(c,"UPDATE metusk_catalog_product SET stock=stock+$1,version=version+1,updated_at=$2 WHERE id=$3",[item.quantity,new Date().toISOString(),item.productId]);
        }
      }
      const now = new Date().toISOString(), detail = status !== previous.status ? `Status: ${status}${status === "Cancelled" ? "; stock released." : "."}` : paymentStatus !== previous.paymentStatus ? "Offline payment recorded by admin." : "Courier/parcel details updated.";
      const history = [...previous.history, {at: now, detail}];
      await query(c, "UPDATE neha_order SET status=$1,payment_status=$2,payment_reference=$3,shipment=$4,history=$5,updated_at=$6,version=version+1,awb=$9,paid_at=CASE WHEN $2='Paid' AND paid_at IS NULL THEN $6 ELSE paid_at END WHERE id=$7 AND version=$8", [String(status), paymentStatus, paymentReference, JSON.stringify(shipment), JSON.stringify(history), now, id, row.version, shipment.awb]);
      await this.audit(c, actor.id, "physical.order_updated", id);
      const [updated] = await query<OrderRow>(c, "SELECT * FROM neha_order WHERE id=$1", [id]);
      return orderView(updated);
    }, true);
  }
}
