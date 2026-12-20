import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seedRetailDemo } from "../scripts/seed-retail-demo.ts";
import { CommerceDatabase } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { commerceAnalytics } from "../lib/commerce-analytics.ts";
import { CatalogStore } from "../lib/catalog-store.ts";
import { RetailStore } from "../lib/retail-store.ts";
import { canPrintDispatch, fulfillmentStatuses } from "../lib/retail.ts";
const owner = {id:"local-owner",name:"Owner",email:"owner@example.test",role:"admin",sessionId:"demo-test"};
const now = new Date("2026-12-16T12:00:00Z");

test("local demo samples cover physical-stock/fulfillment states, populate charts and do not duplicate on rerun",async()=>{
  const database = new DatabaseSync(":memory:"); database.exec("PRAGMA foreign_keys=ON");
  try {
    assert.deepEqual((await seedRetailDemo(database,owner,now)).added,{products:12,customers:20,orders:45});
    const db = new CommerceDatabase(database), retail = new RetailStore(db);
    const orders = await retail.orders();
    assert.equal(orders.length,45);assert.equal(new Set(orders.map(order=>order.id)).size,45);
    assert.deepEqual(new Set(orders.map(order=>order.status)),new Set(fulfillmentStatuses));
    assert.ok(orders.some(order=>order.items.length>1));assert.ok(orders.some(order=>order.items.some(item=>item.quantity>1)));
    assert.ok(orders.every(order=>order.customerName.startsWith("Demo ") && order.email.endsWith(".example.test")));
    assert.ok(orders.filter(canPrintDispatch).length>0);assert.ok(orders.filter(canPrintDispatch).every(order=>order.shipment.awb.startsWith("DEMO-AWB-")));
    const products = (await new CatalogStore(database).snapshot()).products;
    assert.ok(products.reduce((sum,product)=>sum+product.sales,0)>0);
    assert.ok(products.every(product=>product.stock!>=0));assert.ok(products.some(product=>product.stock===0));assert.ok(products.some(product=>product.stock===3));assert.ok(products.some(product=>product.status==="Draft"));
    const metrics = await commerceAnalytics(new CommerceStore(db),"month",now);
    assert.ok(metrics.summary.capturedPaise>0);assert.ok(metrics.summary.newCustomers>0);assert.ok(metrics.categorySales!.filter(category=>category.sales>0).length>1);
    const before = JSON.stringify({products,orders,shipping:await retail.shipping()});
    assert.deepEqual((await seedRetailDemo(database,owner,new Date(+now+86400000))).added,{products:0,customers:0,orders:0});
    assert.equal(JSON.stringify({products:(await new CatalogStore(database).snapshot()).products,orders:await retail.orders(),shipping:await retail.shipping()}),before);
  } finally {database.close();}
});

test("demo seeding preserves existing owner products, orders, customers and configured shipping",async()=>{
  const database = new DatabaseSync(":memory:"); database.exec("PRAGMA foreign_keys=ON");
  try {
    const catalog = new CatalogStore(database), db = new CommerceDatabase(database), commerce = new CommerceStore(db), retail = new RetailStore(db);
    await catalog.migrate();await commerce.migrate();
    await catalog.create([{name:"Existing owner product",sku:"OWNER-001",price:"25",stock:7,status:"Published",category:"Hotfix"}],owner.id);
    const id = await commerce.createCustomer({name:"Existing buyer",email:"existing@example.test",country:"India"},owner);
    await retail.saveShipping({pickupName:"Existing Store",pickupPhone:"9876543210",pickupAddress:"Existing pickup address, Surat",pickupPin:"395001",flatCharge:"75",freeAbove:"",version:1},owner);
    const product=(await catalog.snapshot()).products[0];
    const order=await retail.createOrder({customerId:id,requestId:"existing-order",items:[{productId:product.id,quantity:1}],address:{name:"Existing buyer",phone:"9876543210",line1:"Existing delivery address",city:"Surat",state:"Gujarat",pin:"395001"}},owner,true);
    const beforeProduct = (await catalog.snapshot()).products.find(row=>row.id===product.id), beforeShipping=await retail.shipping();
    await seedRetailDemo(database,owner,now);
    assert.deepEqual((await catalog.snapshot()).products.find(row=>row.id===product.id),beforeProduct);
    assert.deepEqual((await retail.orders()).find(row=>row.id===order.id),order);
    assert.deepEqual(await retail.shipping(),beforeShipping);
    assert.equal(database.prepare("SELECT name FROM metusk_customer WHERE id=?").get(id)!.name,"Existing buyer");
  } finally {database.close();}
});

test("demo CLI refuses production, PostgreSQL and non-localhost origins before opening the application database",()=>{
  const script=fileURLToPath(new URL("../scripts/seed-retail-demo.ts",import.meta.url));
  for(const settings of [{NODE_ENV:"production"},{DATABASE_URL:"postgres://example.invalid/demo"},{BETTER_AUTH_URL:"https://store.example.test"}] as const) {
    const result=spawnSync(process.execPath,["--experimental-strip-types",script],{encoding:"utf8",env:{...process.env,NODE_ENV:"development",DATABASE_URL:"",AUTH_DATABASE_PATH:":memory:",BETTER_AUTH_URL:"http://127.0.0.1:3000",...settings}});
    assert.notEqual(result.status,0);assert.match(result.stderr,/restricted to local|requires a localhost/);
  }
});
