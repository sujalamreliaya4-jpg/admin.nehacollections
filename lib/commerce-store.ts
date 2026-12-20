import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { CommerceDatabase, query } from "./commerce-db.ts";
import type { Connection } from "./commerce-db.ts";
import { CommerceError, customerInput, identifier, object, text } from "./commerce.ts";
import type { CommerceActor, PayoutPolicy } from "./commerce.ts";
import type { CustomerData } from "./customers.ts";
import type { DesignLicense, LicenseStore } from "./licenses.ts";
import { isCustomerProfileState } from "./customer-profile.ts";
import type { CustomerProfileState } from "./customer-profile.ts";
import { RetailStore } from "./retail-store.ts";
import { RazorpayGateway } from "./razorpay.ts";

export type OrderRow = { id: string; customer_id: string; product_id: string; product_name: string; amount_paise: number; status: "Pending" | "Paid" | "Refunded"; seller_id: string | null; commission_bps: number | null; policy_id: string | null; package_id: string; validity_days: number; created_at: string; paid_at: string | null; request_key: string };
export type PaymentRow = { id: string; order_id: string; provider_order_id: string | null; provider_payment_id: string | null; gateway_key: string | null; status: "pending" | "paid" | "refunded" | "failed"; method: string; operation: string; refund_id: string | null; refund_reason: string; created_at: string; updated_at: string; paid_at: string | null; refunded_at: string | null };
type LicenseRecord = { id: string; order_id: string; customer_id: string; product_id: string; package_id: string; validity_days: number; key_hash: string; key_cipher: string; key_last4: string; issued_at: string; expires_at: string; revoked_at: string | null; revoke_reason: string; history: string };
export const emptyProfile = (): CustomerProfileState => ({ notes: [], deletedDocumentIds: [], dealStages: {}, renewalDate: null });

export class CommerceStore {
  readonly db: CommerceDatabase;
  readonly gateway: RazorpayGateway;
  private key: Buffer | null;
  constructor(db: CommerceDatabase, encryptionKey = "", gateway = new RazorpayGateway()) {
    this.db = db; this.gateway = gateway; this.key = /^[a-f0-9]{64}$/i.test(encryptionKey) ? Buffer.from(encryptionKey, "hex") : null;
  }
  requireKey() { if (!this.key) throw new CommerceError("Commerce encryption is not configured. Run backend:setup or configure COMMERCE_ENCRYPTION_KEY.", 503); return this.key; }
  private encrypt(value: string, id: string) {
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", this.requireKey(), iv); cipher.setAAD(Buffer.from(id));
    return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()]).toString("base64");
  }
  private decrypt(value: string, id: string) {
    const payload = Buffer.from(value, "base64"), decipher = createDecipheriv("aes-256-gcm", this.requireKey(), payload.subarray(0, 12));
    decipher.setAAD(Buffer.from(id)); decipher.setAuthTag(payload.subarray(-16)); return Buffer.concat([decipher.update(payload.subarray(12, -16)), decipher.final()]).toString();
  }
  async audit(c: Connection, actor: string, action: string, target: string, detail = "") { await query(c, "INSERT INTO metusk_commerce_audit(id,actor_id,action,target_id,detail,created_at) VALUES($1,$2,$3,$4,$5,$6)", [randomUUID(), actor, action, target, detail, new Date().toISOString()]); }
  async gatewayEnvironment(c:Connection){
    const key=this.gateway.identity;
    await query(c,"INSERT INTO metusk_commerce_environment(id,gateway_key) VALUES(1,$1) ON CONFLICT DO NOTHING",[key]);
    const [environment]=await query<{gateway_key:string}>(c,"SELECT gateway_key FROM metusk_commerce_environment WHERE id=1");
    if(environment.gateway_key!==key)throw new CommerceError("This database is bound to a different Razorpay account/environment. Use separate test/live databases and restore the original key for these records.",409);
  }
  async migrate() {
    await this.db.run(async (c) => {
      for (const sql of [
        `CREATE TABLE IF NOT EXISTS metusk_commerce_environment(id INTEGER PRIMARY KEY CHECK(id=1),gateway_key TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_customer(id TEXT PRIMARY KEY,user_id TEXT UNIQUE,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,country TEXT NOT NULL,created_at TEXT NOT NULL,last_login_at TEXT,last_seen_at TEXT,profile TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1)`,
        `CREATE TABLE IF NOT EXISTS metusk_customer_login(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES metusk_customer(id),session_id TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_license_package(id TEXT PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL UNIQUE,validity_days INTEGER NOT NULL CHECK(validity_days BETWEEN 1 AND 3650),active INTEGER NOT NULL CHECK(active IN(0,1)),is_default INTEGER NOT NULL CHECK(is_default IN(0,1)))`,
        `CREATE UNIQUE INDEX IF NOT EXISTS metusk_license_default ON metusk_license_package(is_default) WHERE is_default=1`,
        `CREATE TABLE IF NOT EXISTS metusk_seller(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL,store_name TEXT NOT NULL,account_id TEXT UNIQUE,product_config_id TEXT,verified_kyc_version INTEGER,provider_status TEXT NOT NULL DEFAULT 'not_connected',gateway_key TEXT,hold_reason TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_product_seller(product_id TEXT PRIMARY KEY REFERENCES metusk_catalog_product(id),seller_id TEXT NOT NULL REFERENCES metusk_seller(id))`,
        `CREATE TABLE IF NOT EXISTS metusk_payout_policy(id TEXT PRIMARY KEY,commission_bps INTEGER NOT NULL CHECK(commission_bps BETWEEN 0 AND 10000),anchor_local TEXT NOT NULL,timezone TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_order(id TEXT PRIMARY KEY,customer_id TEXT NOT NULL REFERENCES metusk_customer(id),product_id TEXT NOT NULL REFERENCES metusk_catalog_product(id),product_name TEXT NOT NULL,amount_paise INTEGER NOT NULL CHECK(amount_paise BETWEEN 100 AND 100000000),status TEXT NOT NULL CHECK(status IN('Pending','Paid','Refunded')),seller_id TEXT REFERENCES metusk_seller(id),commission_bps INTEGER,policy_id TEXT REFERENCES metusk_payout_policy(id),package_id TEXT NOT NULL REFERENCES metusk_license_package(id),validity_days INTEGER NOT NULL,created_at TEXT NOT NULL,paid_at TEXT,request_key TEXT NOT NULL UNIQUE)`,
        `CREATE TABLE IF NOT EXISTS metusk_payment(id TEXT PRIMARY KEY,order_id TEXT NOT NULL UNIQUE REFERENCES metusk_order(id),provider_order_id TEXT UNIQUE,provider_payment_id TEXT UNIQUE,gateway_key TEXT,status TEXT NOT NULL CHECK(status IN('pending','paid','refunded','failed')),method TEXT NOT NULL,operation TEXT NOT NULL DEFAULT 'idle',refund_id TEXT UNIQUE,refund_reason TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,paid_at TEXT,refunded_at TEXT)`,
        `CREATE TABLE IF NOT EXISTS metusk_refund(id TEXT PRIMARY KEY,payment_id TEXT NOT NULL REFERENCES metusk_payment(id),amount_paise INTEGER NOT NULL CHECK(amount_paise>0),reason TEXT NOT NULL,created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_refund_attempt(id TEXT PRIMARY KEY,payment_id TEXT NOT NULL REFERENCES metusk_payment(id),reason TEXT NOT NULL,provider_id TEXT UNIQUE,state TEXT NOT NULL CHECK(state IN('pending','processed','failed')),created_at TEXT NOT NULL)`,
        `CREATE UNIQUE INDEX IF NOT EXISTS metusk_refund_active_attempt ON metusk_refund_attempt(payment_id) WHERE state='pending'`,
        `CREATE TABLE IF NOT EXISTS metusk_license(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES metusk_order(id),customer_id TEXT NOT NULL REFERENCES metusk_customer(id),product_id TEXT NOT NULL REFERENCES metusk_catalog_product(id),package_id TEXT NOT NULL REFERENCES metusk_license_package(id),validity_days INTEGER NOT NULL,key_hash TEXT NOT NULL UNIQUE,key_cipher TEXT NOT NULL,key_last4 TEXT NOT NULL,issued_at TEXT NOT NULL,expires_at TEXT NOT NULL,revoked_at TEXT,revoke_reason TEXT NOT NULL,history TEXT NOT NULL)`,
        `CREATE UNIQUE INDEX IF NOT EXISTS metusk_license_current ON metusk_license(order_id) WHERE revoked_at IS NULL`,
        `CREATE TABLE IF NOT EXISTS metusk_earning(id TEXT PRIMARY KEY,order_id TEXT NOT NULL REFERENCES metusk_order(id),seller_id TEXT NOT NULL REFERENCES metusk_seller(id),kind TEXT NOT NULL CHECK(kind IN('sale','refund')),gross_paise INTEGER NOT NULL,commission_paise INTEGER,net_paise INTEGER,policy_id TEXT REFERENCES metusk_payout_policy(id),created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_payout(id TEXT PRIMARY KEY,policy_id TEXT NOT NULL REFERENCES metusk_payout_policy(id),cycle_at TEXT NOT NULL,seller_id TEXT NOT NULL REFERENCES metusk_seller(id),amount_paise BIGINT NOT NULL CHECK(amount_paise>0),account_id TEXT NOT NULL,product_config_id TEXT NOT NULL,kyc_version INTEGER NOT NULL,gateway_key TEXT NOT NULL,state TEXT NOT NULL,provider_id TEXT UNIQUE,settlement_id TEXT,reason TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(policy_id,cycle_at,seller_id))`,
        `CREATE TABLE IF NOT EXISTS metusk_payout_allocation(earning_id TEXT PRIMARY KEY REFERENCES metusk_earning(id),payout_id TEXT NOT NULL REFERENCES metusk_payout(id))`,
        `CREATE TABLE IF NOT EXISTS metusk_commerce_audit(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,action TEXT NOT NULL,target_id TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_commerce_request(id TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,body_hash TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(id,actor_id))`,
        `CREATE TABLE IF NOT EXISTS metusk_webhook(id TEXT PRIMARY KEY,event_type TEXT NOT NULL,body_hash TEXT NOT NULL,created_at TEXT NOT NULL)`,
        `CREATE TABLE IF NOT EXISTS metusk_upload(id TEXT PRIMARY KEY,product_id TEXT NOT NULL REFERENCES metusk_catalog_product(id),owner_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,scan_status TEXT NOT NULL CHECK(scan_status IN('clean','quarantined')),created_at TEXT NOT NULL)`,
        "CREATE INDEX IF NOT EXISTS metusk_order_customer ON metusk_order(customer_id,created_at)",
        "CREATE INDEX IF NOT EXISTS metusk_earning_seller ON metusk_earning(seller_id,created_at)",
        "CREATE INDEX IF NOT EXISTS metusk_payout_state ON metusk_payout(state,cycle_at)",
      ]) await query(c, sql);
      if(!(c instanceof DatabaseSync)){
        const [column]=await query<{data_type:string}>(c,"SELECT data_type FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='metusk_payout' AND column_name='amount_paise'");
        if(column?.data_type==="integer")await query(c,"ALTER TABLE metusk_payout ALTER COLUMN amount_paise TYPE BIGINT");
      }
      await query(c, "INSERT INTO metusk_license_package(id,name,name_key,validity_days,active,is_default) VALUES('PKG-standard','Standard','standard',30,1,1) ON CONFLICT DO NOTHING");
    }, true);
    await new RetailStore(this.db).migrate();
  }
  async customers(): Promise<CustomerData> {
    return this.db.run(async (c) => {
      const customers = await query<{ id: string; name: string; email: string; country: string; createdAt: string; lastLoginAt: string | null; lastSeenAt: string | null; referrerId: null }>(c, `SELECT id,name,email,country,created_at AS "createdAt",last_login_at AS "lastLoginAt",last_seen_at AS "lastSeenAt",NULL AS "referrerId" FROM metusk_customer ORDER BY created_at DESC,id`);
      const orders = await query<OrderRow & { customer: string; email: string; refunded_paise:number }>(c, "SELECT o.*,c.name AS customer,c.email,COALESCE((SELECT SUM(r.amount_paise) FROM metusk_refund r JOIN metusk_payment p ON p.id=r.payment_id WHERE p.order_id=o.id),0) AS refunded_paise FROM metusk_order o JOIN metusk_customer c ON c.id=o.customer_id ORDER BY o.created_at DESC,o.id");
      const physical = await query<{id: string; customer_id: string; customer_name: string; email: string; items: string; total_paise: number; payment_status: "Paid" | "Pending"; created_at: string}>(c, "SELECT id,customer_id,customer_name,email,items,total_paise,payment_status,created_at FROM neha_order WHERE status<>'Cancelled' ORDER BY created_at DESC");
      const physicalOrders = physical.map(row => { const items = JSON.parse(row.items) as {productId: string; name: string; quantity: number}[]; return {id: row.id, customerId: row.customer_id, productId: items[0].productId, customer: row.customer_name, email: row.email, product: items.map(item => `${item.name} × ${item.quantity}`).join(", "), amount: row.total_paise / 100, date: row.created_at, status: row.payment_status}; });
      const logins = await query<{ id: string; customerId: string; at: string }>(c, `SELECT id,customer_id AS "customerId",created_at AS "at" FROM metusk_customer_login ORDER BY created_at DESC`);
      // shortcut: admin lists load a full snapshot; introduce server pagination before 5,000 customers/orders.
      return { source: "live", asOf: new Date().toISOString(), customers, orders: [...physicalOrders, ...orders.map((o) => ({ id: o.id, customerId: o.customer_id, productId: o.product_id, licensePackageId: o.package_id, customer: o.customer, email: o.email, product: o.product_name, amount: o.amount_paise / 100, refundedAmount:Number(o.refunded_paise)/100,date: o.created_at, status: o.status }))], logins };
    });
  }
  async createCustomer(value: unknown, actor: CommerceActor) {
    const input = customerInput(value), id = `CUS-${randomUUID()}`;
    await this.db.run(async (c) => {
      await query(c, "INSERT INTO metusk_customer(id,name,email,country,created_at,profile) VALUES($1,$2,$3,$4,$5,$6)", [id,input.name,input.email,input.country,new Date().toISOString(),JSON.stringify(emptyProfile())]);
      await this.audit(c,actor.id,"customer.created",id);
    }, true); return id;
  }
  async customerProfile(id: string) {
    return this.db.run(async (c) => { const [row] = await query<{ profile: string; version: number }>(c,"SELECT profile,version FROM metusk_customer WHERE id=$1",[identifier(id)]); if (!row) throw new CommerceError("Customer not found.",404); return { state: JSON.parse(row.profile) as CustomerProfileState, version: row.version }; });
  }
  async saveProfile(id: string, value: unknown, actor: CommerceActor) {
    const input = object(value);
    if (!isCustomerProfileState(input.state) || input.state.deletedDocumentIds.length || Object.keys(input.state.dealStages).length || input.state.renewalDate !== null) throw new CommerceError("Send valid customer notes. Demo deals/documents cannot be edited in a live profile.");
    const state = input.state;
    await this.db.run(async (c) => {
      const [row] = await query<{ profile: string; version: number }>(c,"SELECT profile,version FROM metusk_customer WHERE id=$1",[identifier(id)]);
      if (!row) throw new CommerceError("Customer not found.",404);
      if (input.version !== row.version) throw new CommerceError("Customer notes changed in another session. Reload before saving.",409);
      const previous = JSON.parse(row.profile) as CustomerProfileState;
      const notes = state.notes.map((note) => { const existing = previous.notes.find((item) => item.id === note.id); return { ...note, author: existing?.author ?? actor.name, createdAt: existing?.createdAt ?? new Date().toISOString() }; });
      await query(c,"UPDATE metusk_customer SET profile=$1,version=version+1 WHERE id=$2",[JSON.stringify({ ...state,notes }),id]);
      await this.audit(c,actor.id,"customer.notes_updated",id);
    },true); return this.customerProfile(id);
  }
  async ownCustomer(actor: CommerceActor & { emailVerified?: boolean }) {
    return this.db.run(async (c) => {
      let [customer] = await query<{ id: string; user_id: string | null }>(c,"SELECT id,user_id FROM metusk_customer WHERE user_id=$1",[actor.id]);
      if (!customer) {
        if (!actor.emailVerified) throw new CommerceError("Verify your account email before linking purchases.",403);
        [customer] = await query(c,"SELECT id,user_id FROM metusk_customer WHERE email=$1",[actor.email.toLowerCase()]);
        if (customer?.user_id && customer.user_id !== actor.id) throw new CommerceError("This customer is already linked to an account.",409);
        const id = customer?.id ?? `CUS-${randomUUID()}`;
        if (customer) await query(c,"UPDATE metusk_customer SET user_id=$1 WHERE id=$2",[actor.id,id]);
        else await query(c,"INSERT INTO metusk_customer(id,user_id,name,email,country,created_at,profile) VALUES($1,$2,$3,$4,'Not provided',$5,$6)",[id,actor.id,actor.name,actor.email.toLowerCase(),new Date().toISOString(),JSON.stringify(emptyProfile())]);
        customer = { id,user_id: actor.id };
      }
      const now = new Date().toISOString();
      const inserted = await query(c,"INSERT INTO metusk_customer_login(id,customer_id,session_id,created_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",[randomUUID(),customer.id,actor.sessionId,now]);
      await query(c,`UPDATE metusk_customer SET last_seen_at=$1${inserted.length ? ",last_login_at=$1" : ""} WHERE id=$2`,[now,customer.id]);
      return customer.id;
    },true);
  }
  async currentPolicy(c: Connection): Promise<PayoutPolicy | null> {
    const [p] = await query<{id:string;commission_bps:number;anchor_local:string;timezone:string;enabled:number;created_at:string}>(c,"SELECT * FROM metusk_payout_policy ORDER BY created_at DESC,id DESC LIMIT 1");
    return p ? { id:p.id,commissionBps:p.commission_bps,anchorLocal:p.anchor_local,timezone:p.timezone,enabled:!!p.enabled,createdAt:p.created_at } : null;
  }
  async createOrder(value: unknown, actor: CommerceActor, customerId?: string) {
    const input = object(value), customer = identifier(customerId ?? input.customerId,"customer"), productId = identifier(input.productId,"product"), requestKey = `${actor.id}:${identifier(input.requestId,"request ID")}`;
    return this.db.run(async (c) => {
      const [existing] = await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE request_key=$1",[requestKey]);
      if (existing) { if (existing.customer_id !== customer || existing.product_id !== productId) throw new CommerceError("This request ID belongs to a different order.",409); return existing; }
      const [person] = await query(c,"SELECT id FROM metusk_customer WHERE id=$1",[customer]); if (!person) throw new CommerceError("Customer not found.",404);
      const [product] = await query<{name:string;price_paise:number;seller_id:string|null}>(c,"SELECT p.name,p.price_paise,s.seller_id FROM metusk_catalog_product p LEFT JOIN metusk_product_seller s ON s.product_id=p.id WHERE p.id=$1 AND p.status='Published' AND p.archived=0",[productId]);
      if (!product) throw new CommerceError("Choose a published product.");
      if (product.price_paise < 100) throw new CommerceError("Paid checkout requires a product priced at least INR 1.");
      const [pack] = await query<{id:string;validity_days:number}>(c,"SELECT id,validity_days FROM metusk_license_package WHERE is_default=1 AND active=1"); if (!pack) throw new CommerceError("Configure an active default licence package.",409);
      const policy = await this.currentPolicy(c), now = new Date().toISOString(), id = `ORD-${randomUUID()}`;
      if (product.seller_id && !policy) throw new CommerceError("Configure the seller commission policy before accepting seller orders.",409);
      await query(c,`INSERT INTO metusk_order(id,customer_id,product_id,product_name,amount_paise,status,seller_id,commission_bps,policy_id,package_id,validity_days,created_at,request_key) VALUES($1,$2,$3,$4,$5,'Pending',$6,$7,$8,$9,$10,$11,$12)`,[id,customer,productId,product.name,product.price_paise,product.seller_id,policy?.commissionBps??null,policy?.id??null,pack.id,pack.validity_days,now,requestKey]);
      await query(c,"INSERT INTO metusk_payment(id,order_id,status,method,created_at,updated_at) VALUES($1,$2,'pending','Not paid',$3,$3)",[`PAY-${randomUUID()}`,id,now]);
      await this.audit(c,actor.id,"order.created",id);
      return (await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE id=$1",[id]))[0];
    },true);
  }
  async issue(c: Connection, order: OrderRow, packageId = order.package_id, days = order.validity_days) {
    const [exists] = await query(c,"SELECT id FROM metusk_license WHERE order_id=$1 AND revoked_at IS NULL",[order.id]); if (exists) return;
    if (order.status !== "Paid") throw new CommerceError("Only a confirmed paid order can receive a licence.",409);
    const [payment]=await query<{operation:string}>(c,"SELECT operation FROM metusk_payment WHERE order_id=$1",[order.id]);
    if(payment?.operation!=="idle")throw new CommerceError("Payment reconciliation must finish before licence access is granted.",409);
    const id = `LIC-${randomUUID()}`, hex = randomBytes(16).toString("hex").toUpperCase(), key = `METUSK-${hex.match(/.{4}/g)!.join("-")}`, now = new Date().toISOString();
    await query(c,`INSERT INTO metusk_license(id,order_id,customer_id,product_id,package_id,validity_days,key_hash,key_cipher,key_last4,issued_at,expires_at,revoke_reason,history) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'',$12)`,[id,order.id,order.customer_id,order.product_id,packageId,days,createHash("sha256").update(key).digest("hex"),this.encrypt(key,id),key.slice(-4),now,new Date(Date.parse(now)+days*86400000).toISOString(),JSON.stringify([{type:"issued",at:now,detail:`${days} days · confirmed purchase`}])]);
  }
  async licenses(customerId?: string): Promise<LicenseStore> {
    return this.db.run(async (c) => {
      const packages = await query<{id:string;name:string;validity_days:number;active:number;is_default:number}>(c,"SELECT * FROM metusk_license_package ORDER BY is_default DESC,name");
      const keys = await query<LicenseRecord>(c,`SELECT * FROM metusk_license${customerId ? " WHERE customer_id=$1" : ""} ORDER BY issued_at DESC,id`,customerId?[customerId]:[]);
      return { source:"live",defaultPackageId:packages.find((p)=>p.is_default)?.id??"",packages:packages.map((p)=>({id:p.id,name:p.name,validityDays:p.validity_days,active:!!p.active})),keys:keys.map((k)=>({id:k.id,key:`METUSK-••••-••••-${k.key_last4}`,orderId:k.order_id,customerId:k.customer_id,productId:k.product_id,packageId:k.package_id,validityDays:k.validity_days,issuedAt:k.issued_at,expiresAt:k.expires_at,revokedAt:k.revoked_at,revokeReason:k.revoke_reason,history:JSON.parse(k.history) as DesignLicense["history"]})) };
    });
  }
  async licenseAction(action: string, value: unknown, actor: CommerceActor) {
    const input = object(value);
    await this.db.run(async (c) => {
      const now = new Date().toISOString();
      const requestId=identifier(input.requestId,"request ID"),hash=createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const [previous]=await query<{action:string;body_hash:string}>(c,"SELECT action,body_hash FROM metusk_commerce_request WHERE id=$1 AND actor_id=$2",[requestId,actor.id]);
      if(previous){if(previous.action!==action||previous.body_hash!==hash)throw new CommerceError("This request ID belongs to a different licence change.",409);return;}
      await query(c,"INSERT INTO metusk_commerce_request(id,actor_id,action,body_hash,created_at) VALUES($1,$2,$3,$4,$5)",[requestId,actor.id,action,hash,now]);
      if (action === "package") {
        const name=text(input.name,"package name",60), days=input.validityDays;
        if (!Number.isInteger(days)||Number(days)<1||Number(days)>3650||typeof input.active!=="boolean") throw new CommerceError("Set validity to 1–3650 days and choose active/inactive.");
        const id=input.id?identifier(input.id):`PKG-${randomUUID()}`;
        const [existing]=await query<{is_default:number}>(c,"SELECT is_default FROM metusk_license_package WHERE id=$1",[id]);
        if(input.id&&!existing)throw new CommerceError("Package not found.",404);
        if(existing?.is_default&&!input.active)throw new CommerceError("Select another default package before disabling this one.",409);
        await query(c,"INSERT INTO metusk_license_package(id,name,name_key,validity_days,active,is_default) VALUES($1,$2,$3,$4,$5,0) ON CONFLICT(id) DO UPDATE SET name=$2,name_key=$3,validity_days=$4,active=$5",[id,name,name.toLowerCase(),Number(days),input.active?1:0]);
        await this.audit(c,actor.id,"license.package_saved",id); return;
      }
      if(action==="default"){
        const id=identifier(input.id),[pack]=await query(c,"SELECT id FROM metusk_license_package WHERE id=$1 AND active=1",[id]);if(!pack)throw new CommerceError("Choose an active package.");
        await query(c,"UPDATE metusk_license_package SET is_default=0 WHERE is_default=1");await query(c,"UPDATE metusk_license_package SET is_default=1 WHERE id=$1",[id]);await this.audit(c,actor.id,"license.default_changed",id);return;
      }
      if(action==="issue"){
        const [order]=await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE id=$1",[identifier(input.orderId)]),[pack]=await query<{id:string;validity_days:number}>(c,"SELECT id,validity_days FROM metusk_license_package WHERE id=$1 AND active=1",[identifier(input.packageId)]);
        if(!order||!pack)throw new CommerceError("Choose a paid order and active package.");
        if((await query(c,"SELECT id FROM metusk_license WHERE order_id=$1 AND revoked_at IS NULL",[order.id])).length)throw new CommerceError("This order already has a current licence.",409);
        await this.issue(c,order,pack.id,pack.validity_days);await this.audit(c,actor.id,"license.issued",order.id);return;
      }
      const id=identifier(input.id),[license]=await query<LicenseRecord & {status:string}>(c,"SELECT l.*,o.status FROM metusk_license l JOIN metusk_order o ON o.id=l.order_id WHERE l.id=$1",[id]);if(!license)throw new CommerceError("Licence not found.",404);
      const history=JSON.parse(license.history) as DesignLicense["history"];
      if(action==="revoke"){
        const reason=text(input.reason,"revocation reason",300,3);
        if(!license.revoked_at){history.push({type:"revoked",at:now,detail:reason});await query(c,"UPDATE metusk_license SET revoked_at=$1,revoke_reason=$2,history=$3 WHERE id=$4",[now,reason,JSON.stringify(history),id]);}
      }else if(action==="renew"){
        if(license.revoked_at||license.status!=="Paid")throw new CommerceError("Only a current licence for a paid order can be renewed.",409);
        const [pack]=await query<{id:string;name:string;validity_days:number}>(c,"SELECT * FROM metusk_license_package WHERE id=$1 AND active=1",[identifier(input.packageId)]);if(!pack)throw new CommerceError("Choose an active package.");
        history.push({type:"renewed",at:now,detail:`${pack.name} · extended ${pack.validity_days} days`});await query(c,"UPDATE metusk_license SET package_id=$1,validity_days=$2,expires_at=$3,history=$4 WHERE id=$5",[pack.id,pack.validity_days,new Date(Math.max(Date.now(),Date.parse(license.expires_at))+pack.validity_days*86400000).toISOString(),JSON.stringify(history),id]);
      }else throw new CommerceError("Unknown licence action.",404);
      await this.audit(c,actor.id,`license.${action}`,id);
    },true);return this.licenses();
  }
  async revealLicense(id: string, actor: CommerceActor, customerId?: string) {
    return this.db.run(async(c)=>{const [license]=await query<LicenseRecord>(c,"SELECT * FROM metusk_license WHERE id=$1",[identifier(id)]);if(!license||(customerId&&license.customer_id!==customerId))throw new CommerceError("Licence not found.",404);await this.audit(c,actor.id,"license.revealed",id);return {id,key:this.decrypt(license.key_cipher,id)};},true);
  }
  async verifyLicense(value: unknown, customerId?: string) {
    const input=object(value), key=text(input.key,"licence key",100).toUpperCase();
    return this.db.run(async(c)=>{const [row]=await query<LicenseRecord & {status:string;operation:string}>(c,"SELECT l.*,o.status,p.operation FROM metusk_license l JOIN metusk_order o ON o.id=l.order_id JOIN metusk_payment p ON p.order_id=o.id WHERE l.key_hash=$1",[createHash("sha256").update(key).digest("hex")]);
      if(!row||row.customer_id!==(customerId??input.customerId)||row.product_id!==input.productId)return {valid:false,reason:"This key does not match the customer and design."};
      const valid=!row.revoked_at&&row.status==="Paid"&&row.operation==="idle"&&Date.parse(row.issued_at)<=Date.now()&&Date.parse(row.expires_at)>Date.now();return {valid,reason:valid?"Licence is valid.":row.revoked_at?row.revoke_reason:row.status!=="Paid"||row.operation!=="idle"?"Payment is not eligible or requires reconciliation.":"Licence is outside its validity period.",expiresAt:row.expires_at};});
  }
}
