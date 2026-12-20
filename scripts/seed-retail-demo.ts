import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";
import { emptyProductDetails } from "../lib/product-details.ts";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CommerceDatabase } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { RetailStore } from "../lib/retail-store.ts";
import type { CommerceActor } from "../lib/commerce.ts";
import type { FulfillmentStatus } from "../lib/retail.ts";

const day = 86400000;
const demoProducts = [
  ["Cotton Everyday Kurti", "Kurtis", 799, 80],
  ["Festive Kurta Set", "Kurta Sets", 1499, 55],
  ["Printed Cotton Saree", "Sarees", 1299, 40],
  ["Silk Blend Saree", "Sarees", 2199, 35],
  ["Chanderi Dupatta", "Dupattas", 599, 80],
  ["Embroidered Dupatta", "Dupattas", 899, 65],
  ["Floral A-Line Dress", "Dresses", 1199, 45],
  ["Classic Straight Kurti", "Kurtis", 699, 70],
  ["Casual Cotton Top", "Tops", 499, 60],
  ["Mirror Work Potli Bag", "Accessories", 399, 3],
  ["Indigo Printed Kurti", "Kurtis", 899, 0],
  ["Festive Palazzo Pants", "Bottoms", 649, 18],
] as const;
const names = ["Aditi", "Priya", "Riya", "Sneha", "Anjali", "Pooja", "Meera", "Kavya", "Nisha", "Neelam", "Ritu", "Divya", "Sana", "Isha", "Mansi", "Payal", "Reena", "Tina", "Seema", "Jiya"];
const cities = [
  ["Surat", "Gujarat", "395001"], ["Ahmedabad", "Gujarat", "380001"],
  ["Mumbai", "Maharashtra", "400001"], ["Pune", "Maharashtra", "411001"],
  ["Jaipur", "Rajasthan", "302001"], ["New Delhi", "Delhi", "110001"],
  ["Bengaluru", "Karnataka", "560001"], ["Indore", "Madhya Pradesh", "452001"],
] as const;
const stages: FulfillmentStatus[] = ["New", "Confirmed", "Packed", "Ready to ship", "Shipped", "Out for delivery", "Delivered", "Delivery failed", "Cancelled"];
const normalPath: FulfillmentStatus[] = ["Confirmed", "Packed", "Ready to ship", "Shipped", "Out for delivery", "Delivered"];

export async function seedRetailDemo(database: DatabaseSync, actor: CommerceActor, now = new Date()) {
  if (actor.role !== "admin") throw new Error("An existing local administrator is required.");
  const catalog = new CatalogStore(database), db = new CommerceDatabase(database), commerce = new CommerceStore(db), retail = new RetailStore(db);
  await catalog.migrate(); await commerce.migrate();
  const added = {products: 0, customers: 0, orders: 0};
  const categories = await catalog.categories();
  for (const category of new Set(demoProducts.map(product => product[1]))) {
    if (!categories.some(name => name.toLowerCase() === category.toLowerCase())) { await catalog.addCategory(category); categories.push(category); }
  }
  let snapshot = await catalog.snapshot();
  for (const [index, [name, category, price, stock]] of demoProducts.entries()) {
    const sku = `DEMO-NC-${String(index+1).padStart(3,"0")}`;
    if (snapshot.products.some(product => product.sku?.toLowerCase() === sku.toLowerCase())) continue;
    await catalog.create([{name: `Demo ${name}`, category, price, stock, sku, status: index === 11 ? "Draft" : "Published"}], actor.id);
    added.products++;
  }
  snapshot = await catalog.snapshot();
  const products = demoProducts.map((_, index) => snapshot.products.find(product => product.sku === `DEMO-NC-${String(index+1).padStart(3,"0")}`)!);
  const customers: {id:string;name:string;email:string}[] = [];
  for (const [index, name] of names.entries()) {
    const email = `customer-${String(index+1).padStart(2,"0")}@demo.neha.example.test`;
    let customer = database.prepare("SELECT id,name,email FROM metusk_customer WHERE email=?").get(email) as {id:string;name:string;email:string} | undefined;
    if (!customer) {
      const id = await commerce.createCustomer({name:`Demo ${name}`,email,country:"India"},actor);
      const age = index < 8 ? 90+index : index < 16 ? 45-index : 15-(index-16);
      const createdAt = new Date(+now-age*day-7200000).toISOString();
      const recent = new Date(+now-(index%4)*day-3600000).toISOString(), seen = new Date(+now-(index<3 ? 120000 : (index%4)*day+3600000)).toISOString();
      database.prepare("UPDATE metusk_customer SET created_at=?,last_login_at=?,last_seen_at=? WHERE id=?").run(createdAt,recent,seen,id);
      for (let login=0;login<2;login++) database.prepare("INSERT INTO metusk_customer_login(id,customer_id,session_id,created_at) VALUES(?,?,?,?)").run(`DEMO-LOGIN-${index+1}-${login}`,id,`DEMO-SESSION-${index+1}-${login}`,login ? recent : new Date(Date.parse(createdAt)+day).toISOString());
      customer = {id,name:`Demo ${name}`,email}; added.customers++;
    }
    customers.push(customer);
  }
  const shipping = await retail.shipping();
  if (!shipping.configured) await retail.saveShipping({version:shipping.version,pickupName:"DEMO — Neha Collection",pickupPhone:"9000000000",pickupAddress:"DEMO ONLY — Sample pickup address, Surat, Gujarat. Replace before real orders.",pickupPin:"395001",flatCharge:"59",freeAbove:"1499"},actor);
  for (let index=0;index<45;index++) {
    const id = `NC-DEMO-${String(index+1).padStart(3,"0")}`;
    if (database.prepare("SELECT id FROM neha_order WHERE id=?").get(id)) continue;
    const customerIndex = index>=30 ? 16+(index-30)%4 : index%16, customer = customers[customerIndex];
    const [city,state,pin] = cities[customerIndex%cities.length], target = stages[index%stages.length];
    const items = [{productId:products[index%9].id,quantity:1+index%2}, ...(index%4 ? [{productId:products[(index+3)%9].id,quantity:1}] : [])];
    const address = {name:customer.name,phone:`900000${String(customerIndex+1).padStart(4,"0")}`,line1:`DEMO House ${customerIndex+1}, Sample Street`,line2:"Fictional address — sample order only",city,state,pin};
    let order = await retail.createOrder({customerId:customer.id,requestId:`retail-demo-${index+1}`,items,address},actor,true);
    const paid = !["New","Confirmed","Cancelled"].includes(target);
    if (paid && order.paymentStatus !== "Paid") order = await retail.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:`DEMO-RECEIPT-${String(index+1).padStart(3,"0")}`},actor);
    const path: FulfillmentStatus[] = target === "New" ? [] : target === "Cancelled" ? ["Cancelled"] : target === "Delivery failed" ? [...normalPath.slice(0,5),"Delivery failed"] : normalPath.slice(0,normalPath.indexOf(target)+1);
    const currentStep = path.indexOf(order.status);
    for (const status of path.slice(currentStep+1)) {
      order = await retail.updateOrder(order.id,{version:order.version,status,...(status === "Packed" ? {shipment:{courier:"DEMO Courier",awb:`DEMO-AWB-${String(index+1).padStart(5,"0")}`,trackingUrl:"",labelUrl:"",weightGrams:350+index%5*100,lengthCm:30,widthCm:24,heightCm:6}} : {})},actor);
    }
    const createdAt = new Date(+now-(44-index)*day-7200000).toISOString();
    const history = order.history.map((event,eventIndex) => ({...event,at:new Date(Date.parse(createdAt)+eventIndex*300000).toISOString()}));
    history[0].detail = "DEMO sample order; synthetic customer/payment/courier data. No money collected or shipment booked.";
    const paidAt = paid ? history.find(event=>event.detail === "Offline payment recorded by admin.")!.at : null;
    database.exec("BEGIN IMMEDIATE");
    try {
      database.prepare("UPDATE neha_order SET id=?,created_at=?,updated_at=?,paid_at=?,history=? WHERE id=?").run(id,createdAt,history.at(-1)!.at,paidAt,JSON.stringify(history),order.id);
      database.prepare("UPDATE metusk_commerce_audit SET target_id=? WHERE target_id=?").run(id,order.id);
      database.exec("COMMIT");
    } catch(error) { database.exec("ROLLBACK"); throw error; }
    added.orders++;
  }
  const sold = new Map<string,number>();
  for (const row of database.prepare("SELECT items FROM neha_order WHERE payment_status='Paid' AND status<>'Cancelled'").all() as {items:string}[]) {
    for (const item of JSON.parse(row.items) as {productId:string;quantity:number}[]) if (products.some(product=>product.id===item.productId)) sold.set(item.productId,(sold.get(item.productId)??0)+item.quantity);
  }
  for (const [productId,quantity] of sold) database.prepare("INSERT INTO metusk_catalog_sales(product_id,sales) VALUES(?,?) ON CONFLICT(product_id) DO NOTHING").run(productId,quantity);
  const savedOrders=await retail.orders();
  for(const product of (await catalog.snapshot()).products.filter(product=>product.sku?.startsWith("DEMO-NC-") && !product.details?.description)) {
    const clothing=!product.name.includes("Potli");
    const details={...emptyProductDetails,mrp:product.price+200,description:`DEMO sample: ${product.name}. Sample specifications for admin testing; replace with actual product details before selling.`,fabric:clothing?"Demo cotton / blend":"Demo embroidered fabric",fit:clothing?"Regular":"",pattern:"Sample design",care:"DEMO: follow actual garment care instructions.",weightGrams:clothing?350:100,lengthCm:30,widthCm:24,heightCm:6,lowStockThreshold:5,sizeChart:clothing?{unit:"cm" as const,columns:["Size","Bust","Waist","Length"],rows:[["S","88","72","100"],["M","94","78","102"],["L","100","84","104"]]}:emptyProductDetails.sizeChart};
    const canAddOptions=product.sku==="DEMO-NC-010" && !savedOrders.some(order=>!["Delivered","Cancelled"].includes(order.status)&&order.items.some(item=>item.productId===product.id));
    const options=canAddOptions?[{id:"DEMO-VAR-010-BLUE",size:"",color:"Blue",sku:"DEMO-NC-010-BLUE",price:product.price,mrp:product.price+200,stock:Math.ceil((product.stock??0)/2)},{id:"DEMO-VAR-010-PINK",size:"",color:"Pink",sku:"DEMO-NC-010-PINK",price:product.price,mrp:product.price+200,stock:Math.floor((product.stock??0)/2)}]:product.variants;
    await catalog.update(product.id,{...product,details,variants:options},actor.id);
  }
  return {added, samples:{products:products.length,customers:customers.length,orders:45}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  nextEnv.loadEnvConfig(process.cwd());
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) throw new Error("Demo seeding is restricted to local development SQLite. Production/PostgreSQL is blocked.");
  if (!["localhost","127.0.0.1","[::1]"].includes(new URL(process.env.BETTER_AUTH_URL ?? "https://invalid.example").hostname)) throw new Error("Demo seeding requires a localhost auth origin.");
  const {authDatabase} = await import("../lib/auth-config.ts");
  if (!(authDatabase instanceof DatabaseSync)) throw new Error("A local SQLite database is required.");
  try {
    const owner = authDatabase.prepare("SELECT id,name,email FROM metusk_admin_user WHERE role='admin' ORDER BY createdAt LIMIT 1").get() as {id:string;name:string;email:string} | undefined;
    if (!owner) throw new Error("Run auth:setup -- --local first.");
    mkdirSync(".openai/local",{recursive:true,mode:0o700});
    const backup = resolve(".openai/local/before-retail-demo.sqlite");
    if (!existsSync(backup)) { authDatabase.prepare("VACUUM INTO ?").run(backup); chmodSync(backup,0o600); }
    const result = await seedRetailDemo(authDatabase,{...owner,role:"admin",sessionId:"local-demo-seed"});
    console.log(JSON.stringify(result,null,2));
    console.log("Local demo data ready. DEMO names/SKUs/AWBs identify samples. No real payment or courier request was sent.");
  } finally { authDatabase.close(); }
}
