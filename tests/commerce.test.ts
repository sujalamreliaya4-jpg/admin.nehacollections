import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getCustomerRows } from "../lib/customers.ts";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CommerceDatabase, query } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { CommercePayments } from "../lib/commerce-payments.ts";
import { CommerceFinance } from "../lib/commerce-finance.ts";
import { CommerceUploads } from "../lib/commerce-uploads.ts";
import { commerceAnalytics } from "../lib/commerce-analytics.ts";
import { CommerceError, cycleInstant, policyInput } from "../lib/commerce.ts";
import { RazorpayGateway, verifySignature } from "../lib/razorpay.ts";
import { createCommerceHandlers } from "../lib/commerce-http.ts";
import { isCommerceSnapshot } from "../lib/commerce-client.ts";
import { isLicenseStore } from "../lib/licenses.ts";
import { isPaymentSnapshot, getPaymentSummary, filterPayments, defaultPaymentFilters, buildPaymentInvoice } from "../lib/payments.ts";

const admin={id:"admin",name:"Owner",email:"owner@example.test",role:"admin",sessionId:"admin-session",emailVerified:true};
const buyer={id:"buyer",name:"Buyer",email:"buyer@example.test",role:"customer",sessionId:"buyer-session",emailVerified:true};
const seller={id:"seller",name:"Seller",email:"seller@example.test",role:"seller",sessionId:"seller-session",emailVerified:true};
const origin="http://localhost:3000", encryptionKey="ab".repeat(32), webhookSecret="isolated-test-webhook-secret";
let database:DatabaseSync, store:CommerceStore, catalog:CatalogStore, payments:CommercePayments, finance:CommerceFinance, uploads:CommerceUploads, directory:string, productId:string, customerId:string;
let providerOrders:Map<string,Record<string,unknown>>, providerPayments:Map<string,Record<string,unknown>>, providerRefunds:Map<string,Record<string,unknown>>, transfers:Map<string,Record<string,unknown>>;
let calls:{path:string;body:Record<string,unknown>|undefined;headers:Headers}[], refundPending:boolean, refundFailed:boolean, timeoutOrder:boolean, timeoutRefund:boolean, timeoutTransfer:boolean;
const transport:typeof fetch=async(input,init)=>{
  const url=new URL(String(input));assert.equal(url.origin,"https://api.razorpay.com");const path=url.pathname.replace("/v1","");
  const body=init?.body?JSON.parse(String(init.body)) as Record<string,unknown>:undefined,headers=new Headers(init?.headers);calls.push({path,body,headers});
  assert.match(headers.get("authorization")??"",/^Basic /);let result:unknown;
  if(path==="/orders"&&body){const id=`order_test${providerOrders.size+1}`;result={id,...body,status:"created"};providerOrders.set(id,result as Record<string,unknown>);if(timeoutOrder)throw new Error("Response lost");}
  else if(/^\/orders\/[^/]+\/payments$/.test(path)){const id=path.split("/")[2];result={items:[...providerPayments.values()].filter(p=>p.order_id===id)};}
  else if(/^\/orders\//.test(path))result=providerOrders.get(path.split("/")[2]);
  else if(/^\/payments\/[^/]+\/capture$/.test(path)&&body){const payment=providerPayments.get(path.split("/")[2])!;payment.status="captured";payment.captured=true;result=payment;}
  else if(/^\/payments\/[^/]+\/refund$/.test(path)&&body){
    assert.equal(headers.get("x-refund-idempotency"),body.receipt);const payment=providerPayments.get(path.split("/")[2])!;
    let refund=[...providerRefunds.values()].find(r=>r.receipt===body.receipt);
    if(!refund){refund={id:`rfnd_test${providerRefunds.size+1}`,payment_id:payment.id,currency:"INR",amount:body.amount,receipt:body.receipt,status:refundFailed?"failed":refundPending?"pending":"processed"};providerRefunds.set(String(refund.id),refund);}
    if(refund.status==="processed")payment.amount_refunded=refund.amount;result=refund;if(timeoutRefund)throw new Error("Response lost");
  }
  else if(/^\/payments\/[^/]+\/refunds$/.test(path)){result={items:[...providerRefunds.values()].filter(r=>r.payment_id===path.split("/")[2])};}
  else if(/^\/payments\//.test(path))result=providerPayments.get(path.split("/")[2]);
  else if(/^\/refunds\//.test(path))result=providerRefunds.get(path.split("/")[2]);
  else if(/^\/accounts\/[^/]+\/products\//.test(path))result={id:"acc_prd_test",account_id:"acc_test",product_name:"route",activation_status:"activated",active_configuration:{settlements:{account_number:"00123456789",ifsc_code:"SBIN0001234",beneficiary_name:"Seller"}}};
  else if(/^\/accounts\//.test(path))result={id:"acc_test",type:"route",status:"created",email:seller.email};
  else if(path==="/transfers"&&body){const key=headers.get("x-transfer-idempotency")!;let transfer=transfers.get(key);if(!transfer){transfer={id:`trf_test${transfers.size+1}`,recipient:body.account,amount:body.amount,currency:body.currency,status:"processed",settlement_status:"pending",amount_reversed:0,notes:body.notes};transfers.set(key,transfer);}result=transfer;if(timeoutTransfer)throw new Error("Response lost");}
  else if(/^\/transfers\//.test(path))result=[...transfers.values()].find(t=>t.id===path.split("/")[2]);
  else throw new Error(`Unexpected mock provider request: ${path}`);
  return Response.json(result??{error:"not_found"},{status:result?200:404});
};
function api(user:typeof admin|null=admin){return createCommerceHandlers({store:()=>store,finance:()=>finance,uploads:()=>uploads,session:async()=>user,origins:[origin,"http://127.0.0.1:3000"],csrfSecret:"test-csrf-secret",webhookSecret});}
function request(path:string,body?:unknown,headers:Record<string,string>={},method="POST"){return new Request(`${origin}/api/admin/${path}`,body===undefined?{headers}:{method,headers:{Origin:origin,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});}
async function order(){return store.createOrder({customerId,productId,requestId:randomUUID()},admin);}
async function captured(){const o=await order(),checkout=await payments.checkout(o.id,admin);const p={id:`pay_test${providerPayments.size+1}`,order_id:checkout.providerOrderId,amount:o.amount_paise,currency:"INR",status:"captured",captured:true,method:"upi",amount_refunded:0};providerPayments.set(p.id,p);await payments.syncOrder(o.id);return {o,p,payment:(await payments.snapshot()).records.find(p=>p.orderId===o.id)!};}
async function prepareSeller(){await finance.register(seller,{storeName:"Seller Studio"});database.prepare("INSERT INTO seller_kyc(owner_id,version,status) VALUES(?,1,'approved')").run(seller.id);await finance.savePolicy({commissionPercent:"15.00",anchorLocal:"2026-01-01T00:00",timezone:"Asia/Kolkata",enabled:true},admin);await finance.assignProduct(productId,{sellerId:seller.id},admin);await finance.connectSeller(seller.id,{accountId:"acc_test",productConfigId:"acc_prd_test"},admin);}

beforeEach(async()=>{
  directory=mkdtempSync(join(tmpdir(),"metusk-commerce-test-"));database=new DatabaseSync(join(directory,"app.sqlite"));database.exec("PRAGMA foreign_keys=ON; CREATE TABLE metusk_admin_user(id TEXT PRIMARY KEY,name TEXT,email TEXT); CREATE TABLE seller_kyc(owner_id TEXT PRIMARY KEY,version INTEGER,status TEXT);");
  for(const u of[admin,buyer,seller])database.prepare("INSERT INTO metusk_admin_user VALUES(?,?,?)").run(u.id,u.name,u.email);
  providerOrders=new Map();providerPayments=new Map();providerRefunds=new Map();transfers=new Map();calls=[];refundPending=false;refundFailed=false;timeoutOrder=false;timeoutRefund=false;timeoutTransfer=false;
  catalog=new CatalogStore(database);await catalog.migrate();store=new CommerceStore(new CommerceDatabase(database),encryptionKey,new RazorpayGateway("rzp_test_isolated","isolated-secret",transport));await store.migrate();
  payments=new CommercePayments(store);finance=new CommerceFinance(store,async()=>({version:1,status:"approved",email:seller.email,accountNumber:"00123456789",ifsc:"SBIN0001234",accountHolder:"Seller"}),true);uploads=new CommerceUploads(store,join(directory,"files"));
  await catalog.create([{name:"Design",category:"Hotfix",price:"123.45",status:"Published"}],admin.id);productId=(await catalog.snapshot()).products[0].id;customerId=await store.createCustomer({name:"Buyer",email:buyer.email,country:"India"},admin);
});
afterEach(()=>{database.close();rmSync(directory,{recursive:true,force:true});});

test("fresh migrations are repeatable, empty of demo commerce data and survive database reopening",async()=>{
  await store.migrate();assert.equal((await store.customers()).orders.length,0);assert.equal((await store.licenses()).keys.length,0);const o=await order();
  database.close();database=new DatabaseSync(join(directory,"app.sqlite"));const reopened=new CommerceStore(new CommerceDatabase(database),encryptionKey);assert.equal((await reopened.customers()).orders[0].id,o.id);
  assert.equal((await reopened.licenses()).packages.length,1);assert.equal(isLicenseStore(await reopened.licenses()),true);
});

test("orders take the authoritative price, product and package; retries cannot forge or duplicate them",async()=>{
  const requestId=randomUUID(),input={customerId,productId,requestId,amount:1,status:"Paid",sellerId:"forged",validityDays:999};
  const results=await Promise.all([store.createOrder(input,admin),store.createOrder(input,admin)]);assert.equal(results[0].id,results[1].id);assert.equal(results[0].amount_paise,12345);assert.equal(results[0].status,"Pending");assert.equal(results[0].validity_days,30);assert.equal(results[0].seller_id,null);
  await assert.rejects(store.createOrder({...input,productId:"missing"},admin),/different order/);assert.equal((await store.licenses()).keys.length,0);
  await catalog.update(productId,{name:"Design",category:"Hotfix",price:100,status:"Draft",version:1},admin.id);await assert.rejects(order(),/published/);
});

test("capture creates one licence and one seller credit, freezes the commission and updates catalogue sales",async()=>{
  await prepareSeller();const o=await order();await finance.savePolicy({commissionPercent:30,anchorLocal:"2026-01-01T00:00",timezone:"Asia/Kolkata",enabled:true},admin);
  const checkout=await payments.checkout(o.id,admin);providerPayments.set("pay_captured",{id:"pay_captured",order_id:checkout.providerOrderId,amount:12345,currency:"INR",status:"captured",captured:true,method:"card"});
  await Promise.all([payments.syncOrder(o.id),payments.syncOrder(o.id)]);
  const data=await store.customers(),keys=await store.licenses(),snapshot=await finance.snapshot();assert.equal(data.orders[0].status,"Paid");assert.equal(keys.keys.length,1);assert.equal(snapshot.ledger.length,1);assert.equal(snapshot.ledger[0].commission_paise,1852);assert.equal(snapshot.ledger[0].net_paise,10493);assert.equal((await catalog.snapshot()).products[0].sales,1);
  assert.equal(isPaymentSnapshot(await payments.snapshot()),true);const key=await store.revealLicense(keys.keys[0].id,admin);assert.match(key.key,/^METUSK-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
  assert.equal(JSON.stringify(database.prepare("SELECT * FROM metusk_license").all()).includes(key.key),false);assert.equal((await store.verifyLicense({key:key.key,customerId,productId})).valid,true);
  assert.equal((await store.verifyLicense({key:key.key,customerId:"another",productId})).valid,false);await assert.rejects(store.revealLicense(key.id,buyer,"another"),/not found/);
});

test("payment mismatch, missing configuration and ambiguous checkout never mark an order paid",async()=>{
  const o=await order(),checkout=await payments.checkout(o.id,admin);providerPayments.set("pay_wrong",{id:"pay_wrong",order_id:checkout.providerOrderId,amount:1,currency:"INR",status:"captured",captured:true});await assert.rejects(payments.syncOrder(o.id),/amount/);assert.equal((await store.customers()).orders[0].status,"Pending");assert.equal((await store.licenses()).keys.length,0);
  const unconfigured=new CommerceStore(store.db,encryptionKey);await assert.rejects(new CommercePayments(unconfigured).checkout(o.id,admin),e=>e instanceof CommerceError&&e.status===503);
  timeoutOrder=true;const second=await order();await assert.rejects(payments.checkout(second.id,admin),/unknown/);await assert.rejects(payments.checkout(second.id,admin),/reconciliation/);assert.equal(calls.filter(c=>c.path==="/orders").length,2);
  timeoutOrder=false;const existing=[...providerOrders.values()].find(p=>p.receipt===second.id)!;await payments.reconcileCheckout(second.id,String(existing.id),admin);assert.equal((await payments.checkout(second.id,admin)).providerOrderId,existing.id);
});

test("full refunds are provider-confirmed, idempotent and reverse licences, earnings and sales once",async()=>{
  await prepareSeller();const {o,p,payment}=await captured();refundPending=true;const pending=await payments.refund(payment.id,"Customer request",admin);assert.equal(pending.status,"paid");assert.equal(pending.canRefund,false);assert.equal((await store.customers()).orders[0].status,"Paid");
  const refund=[...providerRefunds.values()][0];refund.status="processed";p.amount_refunded=12345;
  await Promise.all([payments.syncOrder(o.id),payments.syncOrder(o.id)]);assert.equal((await payments.get(payment.id)).status,"refunded");assert.equal((await store.customers()).orders[0].status,"Refunded");assert.ok((await store.licenses()).keys[0].revokedAt);assert.equal((await catalog.snapshot()).products[0].sales,0);
  const ledger=(await finance.snapshot()).ledger;assert.equal(ledger.length,2);assert.equal(ledger.reduce((n,e)=>n+e.net_paise!,0),0);await payments.refund(payment.id,"Customer request",admin);assert.equal(providerRefunds.size,1);
});

test("a lost refund response is reconciled using the same operation and cannot cause a second refund",async()=>{
  const {o,payment}=await captured();timeoutRefund=true;await assert.rejects(payments.refund(payment.id,"Lost response",admin),/unknown/);timeoutRefund=false;await payments.syncOrder(o.id);assert.equal((await payments.get(payment.id)).status,"refunded");await payments.refund(payment.id,"Lost response",admin);assert.equal(providerRefunds.size,1);assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_refund_attempt WHERE state='pending'").get()!.n,0);
});

test("webhooks reject invalid signatures, deduplicate concurrent events and cannot regress a refunded payment",async()=>{
  const {p,payment}=await captured();const body=JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:p.id}}}}),signature=createHmac("sha256",webhookSecret).update(body).digest("hex");
  const req=(sig:string)=>new Request(`${origin}/api/webhooks/razorpay`,{method:"POST",headers:{"x-razorpay-signature":sig,"x-razorpay-event-id":"event_test1"},body});
  assert.equal((await api().webhook(req("bad"))).status,401);assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_webhook").get()!.n,0);
  const responses=await Promise.all([api().webhook(req(signature)),api().webhook(req(signature))]);assert.ok(responses.every(r=>r.status===200));assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_webhook").get()!.n,1);assert.equal((await store.licenses()).keys.length,1);
  await payments.refund(payment.id,"Refund first",admin);const response=await api().webhook(req(signature));assert.equal(response.status,200);assert.equal((await payments.get(payment.id)).status,"refunded");assert.equal(verifySignature(body,signature,"wrong-secret"),false);
});

test("licence renew/revoke/package mutations are persistent, auditable and idempotent",async()=>{
  await captured();let keys=await store.licenses();const id=keys.keys[0].id,input={id,packageId:keys.defaultPackageId,requestId:randomUUID()};const initial=Date.parse(keys.keys[0].expiresAt);
  await Promise.all([store.licenseAction("renew",input,admin),store.licenseAction("renew",input,admin)]);keys=await store.licenses();assert.equal(Date.parse(keys.keys[0].expiresAt)-initial,30*86400000);
  await assert.rejects(store.licenseAction("renew",{...input,packageId:"different"},admin),/different licence/);
  await store.licenseAction("revoke",{id,reason:"Access removed",requestId:randomUUID()},admin);await assert.rejects(store.licenseAction("renew",{...input,requestId:randomUUID()},admin),/current licence/);
  await assert.rejects(store.licenseAction("package",{id:keys.defaultPackageId,name:"Standard",validityDays:30,active:false,requestId:randomUUID()},admin),/default/);
  assert.ok(Number(database.prepare("SELECT COUNT(*) AS n FROM metusk_commerce_audit").get()!.n)>0);
});

test("customer notes use server authors and versions; email ownership is verified before purchase linking",async()=>{
  await assert.rejects(store.createCustomer({name:"Duplicate",email:buyer.email,country:"India"},admin),e=>e instanceof CommerceError&&e.status===409);
  const profile=await store.customerProfile(customerId),state={...profile.state,notes:[{id:randomUUID(),title:"Requirements",category:"Requirements",content:"Need design",tags:[],author:"Forged owner",createdAt:"2020-01-01T00:00:00Z"}]};
  const saved=await store.saveProfile(customerId,{state,version:profile.version},admin);assert.equal(saved.state.notes[0].author,admin.name);assert.notEqual(saved.state.notes[0].createdAt,"2020-01-01T00:00:00Z");await assert.rejects(store.saveProfile(customerId,{state,version:profile.version},admin),/changed/);
  await assert.rejects(store.ownCustomer({...buyer,emailVerified:false}),e=>e instanceof CommerceError&&e.status===403);assert.equal(await store.ownCustomer(buyer),customerId);await store.ownCustomer(buyer);assert.equal((await store.customers()).logins.length,1);
});

test("admin APIs enforce session, role, origin, CSRF, request bounds and safe error responses",async()=>{
  for(const user of[null,buyer,seller]){assert.equal((await api(user).admin(request("workspace"),["workspace"])).status,user?403:401);}
  const response=await api().admin(request("workspace"),["workspace"]),workspace=await response.json();assert.equal(isCommerceSnapshot(workspace),true);assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal((await api().admin(request("customers",{name:"Bad",email:"a@b.test",country:"India"},{Origin:"https://attacker.test"}),["customers"])).status,403);
  assert.equal((await api().admin(request("payments/reconcile",{}),["payments","reconcile"])).status,403);
  assert.equal((await api().admin(request("payments/reconcile",{},{"X-CSRF-Token":workspace.csrfToken}),["payments","reconcile"])).status,200);
  assert.equal((await api().admin(request("customers",{},{"Content-Length":String(1024*1024+1)}),["customers"])).status,413);
  assert.equal((await api().admin(request("customers",{},{"Content-Type":"text/plain"}),["customers"])).status,415);
  assert.equal((await api().admin(request("customers",{name:"Okay",email:"ok@example.test",country:"India"},{Origin:"http://127.0.0.1:3000"}),["customers"])).status,200);
});

test("buyer endpoints bind server identity and never expose another customer's orders or keys",async()=>{
  await captured();const other={...buyer,id:"other-buyer",email:"other@example.test",sessionId:"other-session"};
  const account=await api(other).buyer(request("account"),["account"]);assert.equal(account.status,200);const body=await account.json();assert.equal(body.orders.length,0);assert.equal(body.licenses.keys.length,0);
  const o=await order();assert.equal((await api(other).buyer(request("checkout",{}),["orders",o.id,"checkout"])).status,404);
  const created=await api(other).buyer(request("orders",{customerId,productId,requestId:randomUUID(),amount:1}),["orders"]);assert.equal(created.status,200);assert.notEqual((await created.json()).order.customer_id,customerId);
});

test("common cycles preserve calendar time, month/year boundaries and daylight saving",()=>{
  assert.equal(cycleInstant("2026-12-25T10:00","Asia/Kolkata",1),"2027-01-09T04:30:00.000Z");
  assert.equal(cycleInstant("2026-03-01T10:00","America/New_York",1),"2026-03-16T14:00:00.000Z");
  assert.throws(()=>cycleInstant("2026-02-30T10:00","Asia/Kolkata",0),CommerceError);assert.throws(()=>cycleInstant("2026-03-08T02:30","America/New_York",0),CommerceError);assert.throws(()=>policyInput({commissionPercent:"",anchorLocal:"2026-01-01T10:00",timezone:"UTC",enabled:true}),CommerceError);
});

test("payout reservations cannot overlap, reject changed KYC, catch up after restart and retain unknown transfers",async()=>{
  await prepareSeller();await captured();database.prepare("UPDATE metusk_earning SET created_at='2026-01-01T00:00:00.000Z'").run();
  const results=await Promise.all([finance.reserve(),finance.reserve()]);assert.equal(results.reduce((n,r)=>n+r.reserved,0),1);assert.equal((await finance.snapshot()).payouts.length,1);
  timeoutTransfer=true;await finance.run();assert.equal(transfers.size,1);let payout=(await finance.snapshot()).payouts[0];assert.equal(payout.state,"processing");assert.equal(payout.provider_id,null);assert.ok(payout.reason.includes("unknown"));
  timeoutTransfer=false;await finance.run();assert.equal(transfers.size,1);payout=(await finance.snapshot()).payouts[0];assert.ok(payout.provider_id);assert.equal(payout.state,"processing");
  [...transfers.values()][0].settlement_status="settled";await finance.run();assert.equal((await finance.snapshot()).payouts[0].state,"settled");assert.equal((await finance.snapshot()).sellers[0].availablePaise,0);
  const p=await captured();database.prepare("UPDATE metusk_earning SET created_at='2026-01-18T00:00:00.000Z' WHERE order_id=?").run(p.o.id);database.prepare("UPDATE seller_kyc SET version=2 WHERE owner_id=?").run(seller.id);assert.equal((await finance.reserve()).reserved,0);
});

test("refunds after reservation hold release before any money is transferred",async()=>{
  await prepareSeller();const {payment}=await captured();database.prepare("UPDATE metusk_earning SET created_at='2026-01-01T00:00:00.000Z'").run();await finance.reserve();await payments.refund(payment.id,"Before release",admin);const result=await finance.run();assert.equal(transfers.size,0);assert.ok(result.errors.some(e=>e.error.includes("reduced")));
});

test("file uploads are private, bounded, quarantined without a scanner, and protected by purchase/expiry",async()=>{
  const bytes=Buffer.from("%PDF-1.7\nPrivate test design"),file=await uploads.upload(productId,admin,bytes,"design.pdf","application/pdf");assert.equal(file.scanStatus,"quarantined");assert.equal((await uploads.download(file.id,admin)).bytes.toString(),bytes.toString());
  await assert.rejects(uploads.upload(productId,buyer,bytes,"design.pdf","application/pdf"),/not found/);await assert.rejects(uploads.upload(productId,admin,bytes,"../private.pdf","application/pdf"),CommerceError);await assert.rejects(uploads.upload(productId,admin,bytes,"fake.png","image/png"),CommerceError);await assert.rejects(uploads.download(file.id,buyer,customerId),/not available/);
  await captured();database.prepare("UPDATE metusk_upload SET scan_status='clean' WHERE id=?").run(file.id);assert.equal((await uploads.download(file.id,buyer,customerId)).bytes.length,bytes.length);assert.equal((await uploads.available(customerId)).length,1);assert.equal((await uploads.available("other")).length,0);await assert.rejects(uploads.download(file.id,buyer,"other"),/valid licence/);
  database.prepare("UPDATE metusk_license SET expires_at='2020-01-01T00:00:00.000Z'").run();await assert.rejects(uploads.download(file.id,buyer,customerId),/valid licence/);
  writeFileSync(join(directory,"files",file.id),"tampered");await assert.rejects(uploads.download(file.id,admin),/integrity/);
});

test("analytics reports real captures and refunds, with no fixture traffic or fabricated revenue",async()=>{
  let analytics=await commerceAnalytics(store);assert.equal(analytics.summary.netPaise,0);assert.equal(analytics.summary.customers,1);assert.equal(analytics.summary.products,1);assert.equal(analytics.summary.activeCustomers,0);
  const {payment}=await captured();analytics=await commerceAnalytics(store);assert.equal(analytics.summary.capturedPaise,12345);assert.equal(analytics.summary.paidOrders,1);await payments.refund(payment.id,"Analytics refund",admin);analytics=await commerceAnalytics(store);assert.equal(analytics.summary.refundedPaise,12345);assert.equal(analytics.summary.netPaise,0);assert.equal(analytics.topProducts.length,1);
});

test("a provider-confirmed failed refund permits a new attempt while ambiguous retries reuse the original",async()=>{
  const {payment}=await captured();refundFailed=true;const failed=await payments.refund(payment.id,"Provider failed",admin);assert.equal(failed.status,"paid");assert.equal(failed.canRefund,true);assert.equal(providerRefunds.size,1);
  refundFailed=false;const completed=await payments.refund(payment.id,"Retry confirmed failure",admin);assert.equal(completed.status,"refunded");assert.equal(providerRefunds.size,2);assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_refund_attempt WHERE state='processed'").get()!.n,1);
});

test("out-of-order refund observations block access and payouts until canonical refunds are reconciled",async()=>{
  await prepareSeller();const o=await order(),checkout=await payments.checkout(o.id,admin);const p={id:"pay_alreadyRefunded",order_id:checkout.providerOrderId,amount:12345,currency:"INR",status:"refunded",captured:true,method:"upi",amount_refunded:12345};providerPayments.set(p.id,p);
  const raw=new TextEncoder().encode(JSON.stringify({event:"payment.captured",payload:{payment:{entity:{id:p.id}}}}));await payments.webhook("event_refundObservation",JSON.parse(new TextDecoder().decode(raw)),raw);
  assert.equal((await store.licenses()).keys.length,0);database.prepare("UPDATE metusk_earning SET created_at='2026-01-01T00:00:00.000Z'").run();assert.equal((await finance.reserve()).reserved,0);
  providerRefunds.set("rfnd_external",{id:"rfnd_external",payment_id:p.id,amount:12345,currency:"INR",status:"processed"});await payments.syncOrder(o.id);assert.equal((await store.customers()).orders[0].status,"Refunded");assert.equal((await finance.snapshot()).ledger.reduce((n,e)=>n+e.net_paise!,0),0);
});

test("partial refunds reconcile exact paise and never give duplicated seller credits",async()=>{
  await prepareSeller();const {o,p}=await captured();p.amount_refunded=6000;providerRefunds.set("rfnd_part1",{id:"rfnd_part1",payment_id:p.id,amount:3000,currency:"INR",status:"processed"});providerRefunds.set("rfnd_part2",{id:"rfnd_part2",payment_id:p.id,amount:3000,currency:"INR",status:"processed"});await payments.syncOrder(o.id);
  assert.equal((await store.customers()).orders[0].status,"Paid");assert.ok((await store.licenses()).keys[0].revokedAt);assert.equal((await finance.reserve()).reserved,0);
  const snapshot=await payments.snapshot();assert.equal(isPaymentSnapshot(snapshot),true);assert.equal(getPaymentSummary(snapshot.records,{from:"",to:""}).netPaise,6345);assert.equal(getPaymentSummary(snapshot.records,{from:"",to:""}).refundedPaise,6000);assert.equal(filterPayments(snapshot.records,defaultPaymentFilters,true).length,1);assert.equal(getCustomerRows(await store.customers())[0].totalSpent,63.45);assert.ok(buildPaymentInvoice(snapshot.records[0],"Metusk","live").includes("30.00"));
  p.amount_refunded=12345;providerRefunds.set("rfnd_part3",{id:"rfnd_part3",payment_id:p.id,amount:6345,currency:"INR",status:"processed"});await payments.syncOrder(o.id);const ledger=(await finance.snapshot()).ledger;assert.equal(ledger.length,4);assert.equal(ledger.reduce((n,e)=>n+e.net_paise!,0),0);assert.equal(ledger.reduce((n,e)=>n+e.commission_paise!,0),0);assert.equal((await catalog.snapshot()).products[0].sales,0);
});

test("confirmed failed and reversed transfers release allocations once and may be reserved in a later cycle",async()=>{
  await prepareSeller();await captured();database.prepare("UPDATE metusk_earning SET created_at='2026-01-01T00:00:00.000Z'").run();await finance.run();const first=(await finance.snapshot()).payouts[0];const transfer=[...transfers.values()][0];transfer.status="failed";await finance.run();assert.equal((await finance.snapshot()).payouts.find(p=>p.id===first.id)!.state,"failed");
  await finance.run();const second=(await finance.snapshot()).payouts.find(p=>p.id!==first.id)!;assert.ok(second.provider_id);const next=[...transfers.values()].find(t=>t.id===second.provider_id)!;next.status="reversed";next.amount_reversed=second.amount_paise;await finance.run();assert.equal((await finance.snapshot()).payouts.find(p=>p.id===second.id)!.state,"reversed");
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_payout_allocation WHERE payout_id=?").get(second.id)!.n,0);
});

test("only an unsent reservation can be cancelled; missing commission and provider readiness block release",async()=>{
  await finance.register(seller,{storeName:"Studio"});await finance.assignProduct(productId,{sellerId:seller.id},admin);await assert.rejects(order(),/commission policy/);
  await prepareSeller();await captured();database.prepare("UPDATE metusk_earning SET created_at='2026-01-01T00:00:00.000Z'").run();await finance.reserve();const payout=(await finance.snapshot()).payouts[0];await finance.cancel(payout.id,admin);assert.equal((await finance.snapshot()).payouts[0].state,"cancelled");assert.equal(database.prepare("SELECT COUNT(*) AS n FROM metusk_payout_allocation").get()!.n,0);await assert.rejects(finance.cancel(payout.id,admin),/unsent/);
  await finance.run();const processing=(await finance.snapshot()).payouts.find(p=>p.state==="processing")!;await assert.rejects(finance.cancel(processing.id,admin),/unsent/);
});

test("a database cannot silently mix different test/live Razorpay account keys",async()=>{
  const first=await order();await payments.checkout(first.id,admin);const second=await order(),other=new CommerceStore(store.db,encryptionKey,new RazorpayGateway("rzp_live_otherAccount","other-secret",transport));
  await assert.rejects(new CommercePayments(other).checkout(second.id,admin),/separate test\/live/);assert.equal(providerOrders.size,1);
});

test("PostgreSQL bigint money/count results are exact numbers and unsafe totals fail closed",async()=>{
  const rows=[{amount_paise:"4250000000",empty:null}],connection={query:async()=>({rows,fields:[{name:"amount_paise",dataTypeID:20},{name:"empty",dataTypeID:20}]})} as unknown as Parameters<typeof query>[0];
  assert.deepEqual(await query(connection,"SELECT"),[{amount_paise:4250000000,empty:null}]);rows[0].amount_paise="9007199254740992";await assert.rejects(query(connection,"SELECT"),/integer range/);
});

test("upload storage rejects a parent symlink that resolves inside public",async()=>{
  const previous=process.cwd();mkdirSync(join(directory,"public"));symlinkSync(join(directory,"public"),join(directory,"alias"));process.chdir(directory);
  try{const privateFiles=new CommerceUploads(store,join(directory,"alias","files"));await assert.rejects(privateFiles.upload(productId,admin,Buffer.from("%PDF-1.7\nprivate"),"test.pdf","application/pdf"),/outside public/);}finally{process.chdir(previous);}
});

test("dashboard grouping/comparison reads reconcile to captured totals and do not mutate commerce records",async()=>{
  await captured();const response=await api().admin(request("analytics?period=month&comparison=1"),["analytics"]);assert.equal(response.status,200);const data=await response.json();
  assert.deepEqual(data.categorySales,[{category:"Hotfix",sales:1,revenuePaise:12345}]);assert.deepEqual(data.geography,[{country:"India",revenuePaise:12345}]);
  assert.ok(data.previous.start<data.start);assert.equal(data.previous.summary.capturedPaise,0);assert.equal(data.categorySales.reduce((sum:number,row:{revenuePaise:number})=>sum+row.revenuePaise,0),data.summary.capturedPaise);
  assert.equal((await store.customers()).orders.length,1);assert.equal((await store.licenses()).keys.length,1);
});
