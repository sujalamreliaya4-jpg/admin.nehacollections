import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CommerceDatabase } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { CommercePayments } from "../lib/commerce-payments.ts";
import { buildPaymentInvoice, isPayment, isPaymentSnapshot } from "../lib/payments.ts";
import { RetailStore } from "../lib/retail-store.ts";
import { createRetailHandlers } from "../lib/retail-http.ts";
import { dispatchLabels } from "../lib/retail-label.ts";
import { cartLines, deliveryAddress, shipmentInput } from "../lib/retail.ts";
import { previewProductImport } from "../lib/product-import.ts";
import type { CommerceActor } from "../lib/commerce.ts";
let database: DatabaseSync, catalog: CatalogStore, store: RetailStore, commerce: CommerceStore;
const admin: CommerceActor = {id:"owner",name:"Owner",email:"owner@example.test",role:"admin",sessionId:"owner-session"};
const buyer = {id:"buyer",name:"Customer",email:"buyer@example.test",role:"pending",sessionId:"buyer-session"};
const other = {...buyer,id:"other",email:"other@example.test"};
const address = {name:"Customer",phone:"9876543210",line1:"12 Main Street",line2:"Near park",city:"Surat",state:"Gujarat",pin:"395001"};
const shipping = {pickupName:"Neha Collection",pickupPhone:"9876543210",pickupAddress:"1 Store Street, Surat, Gujarat",pickupPin:"395001",flatCharge:"60",freeAbove:"1000",version:1};
const shipment = {courier:"Example Courier",awb:"AWB-12345",trackingUrl:"https://example.test/track/AWB-12345",labelUrl:"https://example.test/label.pdf",weightGrams:500,lengthCm:20,widthCm:15,heightCm:10};
beforeEach(async () => {
  database = new DatabaseSync(":memory:"); database.exec("PRAGMA foreign_keys=ON; CREATE TABLE metusk_admin_user(id TEXT PRIMARY KEY,name TEXT,email TEXT); INSERT INTO metusk_admin_user VALUES('owner','Owner','owner@example.test')");
  catalog = new CatalogStore(database); await catalog.migrate();
  const db = new CommerceDatabase(database); commerce = new CommerceStore(db,"a".repeat(64)); await commerce.migrate(); store = new RetailStore(db);
  await catalog.create([{name:"Cotton Kurti",category:"Hotfix",price:"500",status:"Published",sku:"NC-001",stock:5},{name:"Scarf",category:"Beads",price:"200",status:"Published",sku:"NC-002",stock:4}],admin.id);
  await store.saveShipping(shipping,admin);
});
afterEach(() => database.close());
async function input(quantity=1, requestId="request-1") { const products=(await catalog.snapshot()).products; return {items:[{productId:products.find(p=>p.sku==="NC-001")!.id,quantity}],address,requestId}; }
const stock = (sku="NC-001") => Number(database.prepare("SELECT stock FROM metusk_catalog_product WHERE sku=?").get(sku)!.stock);

test("physical products and CSV keep validated SKU/stock, reject duplicate SKU and preserve stock on ordinary edits",async()=>{
  const product=(await catalog.snapshot()).products.find(p=>p.sku==="NC-001")!;
  assert.equal(product.stock,5);
  await catalog.update(product.id,{name:product.name,category:product.category,price:"600",status:"Published",version:product.version},admin.id);
  assert.equal(stock(),5);
  await assert.rejects(catalog.create([{name:"Copy",category:"Hotfix",price:"1",status:"Draft",sku:"nc-001",stock:1}],admin.id),/SKU/);
  for(const value of [-1,1.2,"1e2",null]) await assert.rejects(catalog.create([{name:"Invalid",category:"Hotfix",price:"1",status:"Draft",stock:value}],admin.id),/Stock/);
  const rows=previewProductImport("name,category,price,status,sku,stock\nNew,Beads,12.34,Published,NC-003,8",[]);
  assert.equal(rows[0].product?.stock,8);assert.equal(rows[0].product?.sku,"NC-003");
  assert.match(previewProductImport("name,category,price,sku,stock\nNew,Beads,1,NC-001,-1",[product])[0].errors.join(" "),/Duplicate SKU/);
});

test("multi-item orders use server prices/shipping, persist address/items and reserve stock once",async()=>{
  const request=await input(2), products=(await catalog.snapshot()).products;
  request.items.push({productId:products.find(p=>p.sku==="NC-002")!.id,quantity:1});
  const order=await store.createOrder({...request,totalPaise:1,shippingPaise:0,userId:"forged"},buyer);
  assert.equal(order.items.length,2);assert.equal(order.subtotalPaise,120000);assert.equal(order.shippingPaise,0);assert.equal(order.totalPaise,120000);assert.deepEqual(order.address,address);assert.equal(stock(),3);assert.equal(stock("NC-002"),3);
  const retry=await store.createOrder(request,buyer);assert.equal(retry.id,order.id);assert.equal(stock(),3);
  await assert.rejects(store.createOrder({...request,items:[{...request.items[0],quantity:1}]},buyer),/different order details/);
  const customerData=await commerce.customers();assert.equal(customerData.orders[0].id,order.id);assert.equal(customerData.orders[0].amount,1200);
});

test("shipping fee applies below the threshold and later settings/product edits cannot change saved order snapshots",async()=>{
  const request=await input(), order=await store.createOrder(request,buyer);
  assert.equal(order.shippingPaise,6000);assert.equal(order.totalPaise,56000);
  await store.saveShipping({...shipping,flatCharge:"99",version:2},admin);
  const product=(await catalog.snapshot()).products.find(p=>p.sku==="NC-001")!;
  await catalog.update(product.id,{...product,price:"999",version:product.version},admin.id);
  const persisted=(await store.orders())[0];assert.equal(persisted.totalPaise,56000);assert.equal(persisted.items[0].unitPaise,50000);
  await assert.rejects(store.saveShipping({...shipping,version:1},admin),/changed/);
});

test("a stale displayed checkout total rolls back customer creation, stock and order writes",async()=>{
  await assert.rejects(store.createOrder({...await input(),expectedTotalPaise:1},buyer),/changed/);
  assert.equal(stock(),5);assert.equal((await store.orders()).length,0);assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_customer").get()!.n,0);
});

test("only one concurrent buyer can reserve the last unit and a failed multi-item order rolls back all stock",async()=>{
  database.prepare("UPDATE metusk_catalog_product SET stock=1 WHERE sku='NC-001'").run();
  const request=await input();
  const results=await Promise.allSettled([store.createOrder(request,buyer),store.createOrder({...request,requestId:"other-order"},other)]);
  assert.equal(results.filter(result=>result.status==="fulfilled").length,1);assert.equal(stock(),0);
  const products=(await catalog.snapshot()).products;
  await assert.rejects(store.createOrder({items:[{productId:products.find(p=>p.sku==="NC-002")!.id,quantity:1},{productId:products.find(p=>p.sku==="NC-001")!.id,quantity:1}],address,requestId:"failed"},admin),/stock/);
  assert.equal(stock("NC-002"),4);
});

test("cancellation releases stock once and stale product/order edits cannot overwrite a stock reservation",async()=>{
  const product=(await catalog.snapshot()).products.find(p=>p.sku==="NC-001")!, order=await store.createOrder(await input(2),buyer);
  await assert.rejects(catalog.update(product.id,{...product,stock:5},admin.id),/changed/);
  const cancelled=await store.updateOrder(order.id,{version:order.version,status:"Cancelled"},admin);
  assert.equal(cancelled.status,"Cancelled");assert.equal(stock(),5);
  await assert.rejects(store.updateOrder(order.id,{version:cancelled.version,status:"Cancelled"},admin),/Cancelled/);assert.equal(stock(),5);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,status:"Confirmed"},admin),/changed/);
});

test("fulfillment validates steps/parcel details and duplicate AWBs cannot be assigned",async()=>{
  let order=await store.createOrder(await input(),buyer);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,status:"Delivered"},admin),/Cannot change/);
  order=await store.updateOrder(order.id,{version:order.version,status:"Confirmed"},admin);
  order=await store.updateOrder(order.id,{version:order.version,status:"Packed"},admin);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,status:"Ready to ship"},admin),/courier/);
  order=await store.updateOrder(order.id,{version:order.version,status:"Ready to ship",shipment},admin);
  const second=await store.createOrder(await input(1,"second"),buyer);
  await assert.rejects(store.updateOrder(second.id,{version:second.version,shipment},admin),/already exists/);
  assert.equal((await store.orders()).find(value=>value.id===second.id)!.shipment.awb,"");
  for(const status of ["Shipped","Out for delivery","Delivered"]) order=await store.updateOrder(order.id,{version:order.version,status},admin);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,status:"Cancelled"},admin),/Cannot change/);
});

test("offline payment recording requires a reference, is audited and never invents a provider transaction",async()=>{
  const order=await store.createOrder(await input(),buyer);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:""},admin),/reference/);
  const paid=await store.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:"UPI-received-123"},admin);
  assert.equal(paid.paymentStatus,"Paid");assert.equal(paid.paymentReference,"UPI-received-123");assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_payment").get()!.n,0);
  await assert.rejects(store.updateOrder(paid.id,{version:paid.version,status:"Cancelled"},admin),/Refund/);assert.equal(stock(),4);
});

test("cart persists per customer, rechecks stock, and checkout clears only its owner's cart",async()=>{
  const request=await input();await store.saveCart(buyer.id,{items:request.items});assert.equal(stock(),5);
  assert.equal((await store.cart(buyer.id)).items.length,1);assert.equal((await store.cart(other.id)).items.length,0);
  await store.saveCart(other.id,{items:request.items});await store.createOrder(request,buyer);
  assert.equal((await store.cart(buyer.id)).items.length,0);assert.equal((await store.cart(other.id)).items.length,1);
  assert.equal((await store.orders(other.id)).length,0);assert.equal((await store.orders(buyer.id)).length,1);
});

test("physical offline receipts include quantities/delivery and count paid stock exactly once",async()=>{
  const details=await input(), scarf=(await catalog.snapshot()).products.find(product=>product.sku==="NC-002")!;
  details.items.push({productId:scarf.id,quantity:2});
  let order=await store.createOrder(details,buyer);
  const payments=new CommercePayments(commerce);
  let snapshot=await payments.snapshot(), receipt=snapshot.records[0];
  assert.ok(isPaymentSnapshot(snapshot));assert.equal(snapshot.records.length,1);
  assert.equal(receipt.method,"Offline");assert.equal(receipt.status,"pending");assert.equal(receipt.amountPaise,96000);assert.equal(receipt.shippingPaise,6000);
  assert.equal(receipt.items!.length,2);assert.equal(receipt.items![1].quantity,2);assert.equal(receipt.canCapture,false);assert.equal(receipt.canRefund,false);
  assert.match(buildPaymentInvoice(receipt,"Neha","live"),/Payment pending · Not a receipt/);
  order=await store.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:"BANK-received-123"},admin);
  snapshot=await payments.snapshot();receipt=snapshot.records[0];assert.ok(isPaymentSnapshot(snapshot));assert.equal(receipt.status,"paid");assert.equal(receipt.reference,"BANK-received-123");
  const sales=()=>Number(database.prepare("SELECT sales FROM metusk_catalog_sales WHERE product_id=?").get(scarf.id)!.sales);
  assert.equal(sales(),2);
  await assert.rejects(store.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:"duplicate"},admin),/cannot be reverted/);
  order=await store.updateOrder(order.id,{version:order.version,status:"Confirmed"},admin);assert.equal(sales(),2);
  const html=buildPaymentInvoice({...receipt,items:receipt.items!.map(item=>({...item,name:"<script>alert(1)</script>"}))},"Neha","live");
  assert.match(html,/Qty 2 ×/);assert.match(html,/Delivery charge/);assert.ok(html.includes("&lt;script&gt;"));assert.ok(!html.includes("<script>alert"));
  assert.equal(isPayment({...receipt,shippingPaise:6001}),false);
  assert.match(buildPaymentInvoice({...receipt,orderId:"NC-DEMO-001"},"Neha","live"),/No money was collected/);
});

test("dispatch slips escape customer content, require real entered courier data and never change order status",async()=>{
  let order=await store.createOrder({...await input(),address:{...address,name:'<script>alert(1)</script>'}},buyer);
  await assert.rejects(async()=>dispatchLabels([order],await store.shipping(),"test-nonce"),/packed/);
  order=await store.updateOrder(order.id,{version:order.version,status:"Confirmed"},admin);order=await store.updateOrder(order.id,{version:order.version,status:"Packed",shipment},admin);
  const html=dispatchLabels([order],await store.shipping(),"test-nonce");assert.ok(html.includes("&lt;script&gt;"));assert.ok(!html.includes("<script>alert"));assert.ok(html.includes("Not a courier-issued barcode label"));assert.equal((await store.orders())[0].status,"Packed");
});

const origin="http://127.0.0.1:3000";
function request(path:string,body?:unknown,method="POST",from=origin) {return new Request(`${origin}/api/store/${path}`,{method:body===undefined?"GET":method,headers:{"Content-Type":"application/json",Origin:from},...(body===undefined?{}:{body:JSON.stringify(body)})});}
function api(actor:CommerceActor|null) {return createRetailHandlers({store:()=>store,session:async()=>actor,origins:[origin]});}
test("HTTP routes enforce admin/ownership/origin and keep pickup details out of the public catalogue",async()=>{
  assert.equal((await api(null).customer(request("cart"),["cart"])).status,401);
  assert.equal((await api(buyer).admin(request("shipping"),["shipping"])).status,403);
  assert.equal((await api(buyer).customer(request("cart",{items:[]},"PUT","https://attacker.test"),["cart"])).status,403);
  const catalogue=await (await api(null).customer(request("catalogue"),["catalogue"])).json();assert.equal(catalogue.products.length,2);assert.equal(catalogue.shipping.pickupAddress,undefined);
  const own=await api(buyer).customer(request("orders",{...await input(),customerId:"forged",userId:other.id}),["orders"]);assert.equal(own.status,200);
  assert.equal((await (await api(other).customer(request("orders"),["orders"])).json()).orders.length,0);
  const orders=(await (await api(admin).admin(request("orders"),["orders"])).json()).orders;assert.equal(orders.length,1);
  const id=orders[0].id;
  assert.equal((await store.order(id,buyer.id)).id,id);assert.equal((await store.order(id)).id,id);
  await assert.rejects(store.order(id,other.id),error=>error instanceof Error && error.message==="Order not found.");
  for(const actor of [null,other,buyer,admin]) {
    const response=await api(actor).customer(request(`orders/${id}`),["orders",id]);
    assert.equal(response.status,actor===null?401:actor===buyer?200:404);
  }
  assert.equal((await api(admin).admin(request(`orders/${id}`),["orders",id])).status,200);
  assert.equal((await api(buyer).customer(request("orders/missing"),["orders","missing"])).status,404);
  assert.equal((await api(buyer).admin(request("labels"),["labels"])).status,403);
});

test("existing email records cannot be taken over by unverified customers",async()=>{
  await commerce.createCustomer({name:"Existing",email:buyer.email,country:"India"},admin);
  await assert.rejects(store.createOrder(await input(),buyer),/Verify your email/);assert.equal(stock(),5);
  const order=await store.createOrder(await input(),{...buyer,emailVerified:true});assert.equal(order.email,buyer.email);
});

test("address, quantity and tracking validation reject malformed/bounded inputs",()=>{
  for(const phone of ["123","0000000000"]) assert.throws(()=>deliveryAddress({...address,phone}),/mobile/);
  assert.throws(()=>deliveryAddress({...address,pin:"000000"}),/PIN/);
  for(const quantity of [0,-1,1.5,1000]) assert.throws(()=>cartLines([{productId:"p",quantity}]),/Quantity/);
  assert.throws(()=>cartLines([{productId:"p",quantity:1},{productId:"p",quantity:2}]),/duplicate/);
  assert.throws(()=>shipmentInput({...shipment,trackingUrl:"javascript:alert(1)"}),/HTTPS/);
  assert.throws(()=>shipmentInput({...shipment,labelUrl:"https://user:password@example.test/label"}),/HTTPS/);
});

test("original dashboard analytics include physical receipts once, count orders rather than units, and preserve the payment date",async()=>{
  const {commerceAnalytics}=await import("../lib/commerce-analytics.ts");
  let order=await store.createOrder(await input(2),buyer);
  let snapshot=await commerceAnalytics(commerce,"month",new Date(Date.now()+1000));assert.equal(snapshot.summary.pendingOrders,1);assert.equal(snapshot.summary.totalOrders,1);assert.equal(snapshot.summary.capturedPaise,0);
  order=await store.updateOrder(order.id,{version:order.version,paymentStatus:"Paid",paymentReference:"received-physical-001"},admin);
  const paidAt=database.prepare("SELECT paid_at FROM neha_order WHERE id=?").get(order.id)!.paid_at;
  snapshot=await commerceAnalytics(commerce,"month",new Date(Date.now()+1000));
  assert.equal(snapshot.summary.capturedPaise,100000);assert.equal(snapshot.summary.paidUnits,2);assert.equal(snapshot.summary.paidOrders,1);assert.equal(snapshot.summary.pendingOrders,0);
  assert.equal(snapshot.categorySales?.find(row=>row.category==="Hotfix")?.sales,2);assert.equal(snapshot.timeline.reduce((sum,day)=>sum+day.orders,0),1);
  order=await store.updateOrder(order.id,{version:order.version,status:"Confirmed"},admin);
  assert.equal(database.prepare("SELECT paid_at FROM neha_order WHERE id=?").get(order.id)!.paid_at,paidAt);
  const second=await store.createOrder(await input(1,"with-shipping"),other);
  await store.updateOrder(second.id,{version:second.version,paymentStatus:"Paid",paymentReference:"received-physical-002"},admin);
  snapshot=await commerceAnalytics(commerce,"month",new Date(Date.now()+1000));
  assert.equal(snapshot.summary.capturedPaise,156000);assert.equal(snapshot.summary.paidUnits,3);assert.equal(snapshot.categorySales?.reduce((sum,row)=>sum+row.revenuePaise,0),150000);
});
