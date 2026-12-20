import test,{beforeEach,afterEach} from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import sharp from "sharp";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CatalogError,isCatalogSnapshot } from "../lib/catalog.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { CommerceDatabase } from "../lib/commerce-db.ts";
import { RetailStore } from "../lib/retail-store.ts";
import { createRetailHandlers } from "../lib/retail-http.ts";
import { createCatalogHandlers } from "../lib/catalog-http.ts";
import { emptyProductDetails,productDetailsInput,productVariantsInput,lowStock } from "../lib/product-details.ts";
import { normalizeProductImage,productImageLimit } from "../lib/product-images.ts";
import { cartLines } from "../lib/retail.ts";
let db:DatabaseSync,catalog:CatalogStore,retail:RetailStore;
const admin={id:"owner",role:"admin",name:"Owner",email:"owner@example.test",sessionId:"session"};
const buyer={...admin,id:"buyer",role:"pending",email:"buyer@example.test"};
const base={name:"Cotton Set",category:"Hotfix",sku:"NC-BASE",stock:4,price:"500",status:"Published"};
const details={...emptyProductDetails,description:"Cotton set\nTwo pieces",fabric:"Cotton",care:"Hand wash",mrp:800,weightGrams:300,lengthCm:25,widthCm:20,heightCm:5,lowStockThreshold:2,sizeChart:{unit:"cm" as const,columns:["Size","Bust"],rows:[["M","92"],["L","100"]]}};
const variants=[{id:"variant-m",size:"M",color:"Blue",sku:"NC-M-BL",price:550.25,mrp:800,stock:2},{id:"variant-l",size:"L",color:"Blue",sku:"NC-L-BL",price:600,mrp:850,stock:1}];
const address={name:"Buyer",phone:"9876543210",line1:"12 Main Street",line2:"",city:"Surat",state:"Gujarat",pin:"395001"};
beforeEach(async()=>{db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");catalog=new CatalogStore(db);await catalog.migrate();const connection=new CommerceDatabase(db);await new CommerceStore(connection).migrate();retail=new RetailStore(connection);await retail.saveShipping({pickupName:"Neha",pickupPhone:"9876543210",pickupAddress:"12 Pickup Street",pickupPin:"395001",flatCharge:"50",freeAbove:"",version:1},admin);});
afterEach(()=>db.close());
const current=async()=>(await catalog.snapshot()).products[0];
async function createVariantProduct(){await catalog.create([{...base,details,variants}],admin.id);return current();}
const orderInput=(productId:string,variantId="variant-m",requestId="order-1")=>({items:[{productId,variantId,quantity:1}],address,requestId});

test("product metadata/variant migration is additive and old edits preserve descriptions and options",async()=>{
  const product=await createVariantProduct();assert.equal(product.stock,3);assert.equal(product.details!.mrp,800);assert.equal(product.variants!.length,2);assert.ok(isCatalogSnapshot(await catalog.snapshot()));
  await catalog.update(product.id,{...base,name:"Renamed",version:product.version},admin.id);
  const edited=await current();assert.equal(edited.stock,3);assert.deepEqual(edited.details,product.details);assert.deepEqual(edited.variants,product.variants);
  await catalog.migrate();assert.deepEqual(await current(),edited);
  await assert.rejects(catalog.update(product.id,{...product,name:"Stale"},admin.id),/changed/);
});

test("variant cart identity, server price, atomic deduction/retry and cancellation preserve each size",async()=>{
  const product=await createVariantProduct(),input=orderInput(product.id);
  input.items.push({productId:product.id,variantId:"variant-l",quantity:1});
  assert.equal(cartLines(input.items).length,2);assert.throws(()=>cartLines([input.items[0],input.items[0]]),/duplicate/);
  await assert.rejects(retail.createOrder({...input,items:[{productId:product.id,quantity:1}]},buyer),/Choose an available/);
  await assert.rejects(retail.createOrder({...input,items:[{productId:product.id,variantId:"forged",quantity:1}]},buyer),/unavailable/);
  await retail.saveCart(buyer.id,{items:input.items});assert.equal((await retail.cart(buyer.id)).items.length,2);
  const order=await retail.createOrder(input,buyer);assert.equal(order.items[0].sku,"NC-M-BL");assert.match(order.items[0].name,/M \/ Blue/);assert.equal(order.totalPaise,120025);
  assert.equal(order.shipment.weightGrams,600);assert.equal(order.shipment.lengthCm,25);assert.equal((await current()).stock,1);
  assert.equal((await retail.createOrder(input,buyer)).id,order.id);assert.equal((await current()).stock,1);
  await assert.rejects(retail.createOrder({...input,items:[input.items[1]]},buyer),/different order/);
  await assert.rejects(catalog.update(product.id,{...product,name:"stale"},admin.id),/changed/);
  const archived=await current();await catalog.update(archived.id,{...archived,archived:true},admin.id);
  assert.equal((await retail.products()).length,0);await assert.rejects(retail.createOrder({...input,requestId:"new-order"},buyer),/unavailable/);
  const cancelled=await retail.updateOrder(order.id,{version:order.version,status:"Cancelled"},admin);assert.equal((await current()).stock,3);assert.ok((await current()).archived);
  assert.deepEqual((await current()).variants!.map(row=>[row.id,row.stock]).sort(),[["variant-l",1],["variant-m",2]]);
  await assert.rejects(retail.updateOrder(order.id,{version:cancelled.version,status:"Cancelled"},admin),/Cancelled/);
});

test("concurrent customers cannot oversell one size or borrow a different product's option",async()=>{
  const product=await createVariantProduct();const results=await Promise.allSettled([retail.createOrder(orderInput(product.id,"variant-l","one"),buyer),retail.createOrder(orderInput(product.id,"variant-l","two"),{...buyer,id:"other",email:"other@example.test"})]);
  assert.equal(results.filter(result=>result.status==="fulfilled").length,1);assert.equal((await current()).variants!.find(row=>row.id==="variant-l")!.stock,0);
  await catalog.create([{...base,name:"Other",sku:"OTHER"}],admin.id);const other=(await catalog.snapshot()).products.find(row=>row.sku==="OTHER")!;
  await assert.rejects(retail.createOrder(orderInput(other.id),buyer),/unavailable/);
  await assert.rejects(catalog.update(other.id,{...other,variants},admin.id),/another product/);
});

test("variant conversion/removal protects open orders and existing physical stock",async()=>{
  await catalog.create([base],admin.id);let product=await current();const order=await retail.createOrder({items:[{productId:product.id,quantity:1}],address,requestId:"base"},buyer);
  product=await current();await assert.rejects(catalog.update(product.id,{...product,variants},admin.id),/open orders/);assert.equal((await current()).stock,3);
  await retail.updateOrder(order.id,{version:order.version,status:"Cancelled"},admin);product=await current();await catalog.update(product.id,{...product,variants},admin.id);
  product=await current();await assert.rejects(catalog.update(product.id,{...product,variants:[variants[0]]},admin.id),/stock to zero/);
  await assert.rejects(catalog.update(product.id,{...product,variants:[]},admin.id),/at least one variant/);
  await assert.rejects(catalog.update(product.id,{...product,sku:"NC-M-BL"},admin.id),/globally unique/);
  await assert.rejects(catalog.create([{...base,name:"Another",sku:"NC-M-BL"}],admin.id),/globally unique/);
});

test("low-stock alerts consider individual variants, respect thresholds and ignore archived products",()=>{
  assert.equal(lowStock({stock:100,details,variants}),true);assert.equal(lowStock({stock:100,details:{...details,lowStockThreshold:0},variants}),false);assert.equal(lowStock({stock:0,details}),true);assert.equal(lowStock({stock:0,details,archived:true}),false);
});

test("image upload decodes/normalizes photos, enforces role/origin/size and hides draft/archived photos",async()=>{
  const bytes=await sharp({create:{width:8,height:6,channels:3,background:"#e9ab93"}}).png().toBuffer();
  const normalized=await normalizeProductImage(bytes,"image/png");assert.equal((await sharp(Buffer.from(normalized,"base64")).metadata()).format,"webp");
  const origin="http://127.0.0.1:3000", handlers=(user:typeof admin|null)=>createCatalogHandlers(()=>catalog,async()=>user,[origin]);
  const request=(from=origin)=>new Request(`${origin}/api/admin/product-images`,{method:"POST",headers:{Origin:from,"Content-Type":"image/png"},body:new Uint8Array(bytes)});
  assert.equal((await handlers(null).uploadImage(request())).status,401);assert.equal((await handlers(buyer).uploadImage(request())).status,403);assert.equal((await handlers(admin).uploadImage(request("https://attacker.test"))).status,403);
  const response=await handlers(admin).uploadImage(request());assert.equal(response.status,201);const image=await response.json();
  await catalog.create([{...base,status:"Draft",details:{...details,images:[{...image,alt:"Cotton photo"}]}}],admin.id);let product=await current();const id=image.url.split("/").at(-1)!;
  const get=new Request(`${origin}${image.url}`);
  assert.equal((await handlers(null).image(get,id)).status,404);assert.equal((await handlers(admin).image(get,id)).status,200);
  await assert.rejects(retail.product(product.id),/not found/);assert.equal((await retail.product(product.id,true)).id,product.id);
  await catalog.update(product.id,{...product,status:"Published"},admin.id);product=await current();assert.equal((await handlers(null).image(get,id)).headers.get("content-type"),"image/webp");
  assert.equal((await retail.product(product.seo!.slug)).details.images[0].alt,"Cotton photo");
  await catalog.update(product.id,{...product,archived:true},admin.id);assert.equal((await handlers(null).image(get,id)).status,404);await assert.rejects(retail.product(product.id),/not found/);
  await assert.rejects(normalizeProductImage(Buffer.from("<svg onload=alert(1)>"),"image/svg+xml"),/JPG/);await assert.rejects(normalizeProductImage(Buffer.from("bad"),"image/png"),/decoded/);await assert.rejects(normalizeProductImage(new Uint8Array(productImageLimit+1),"image/png"),/5 MB/);
});

test("metadata, money, chart and option validation reject malformed and unsafe values",async()=>{
  for(const patch of [{images:[{url:"https://attacker.test/image.svg",alt:"x"}]},{description:"x".repeat(10001)},{sizeChart:{unit:"cm",columns:["Size","Size"],rows:[]}},{sizeChart:{unit:"cm",columns:["Size","Bust"],rows:[["M"]]}},{weightGrams:-1},{lowStockThreshold:1.5}]) assert.throws(()=>productDetailsInput({...details,...patch}),CatalogError);
  assert.throws(()=>productVariantsInput([variants[0],{...variants[1],size:"M"}]),/different/);assert.throws(()=>productVariantsInput([{...variants[0],price:900}]),/MRP/);
  await assert.rejects(catalog.create([{...base,details:{...details,mrp:400}}],admin.id),/MRP/);
  assert.equal((await catalog.snapshot()).products.length,0);
});

test("catalogue detail API is ready for a separately designed website and hides draft/archive records",async()=>{
  await catalog.create([{...base,details}],admin.id);let product=await current();
  const origin="http://127.0.0.1:3000", api=createRetailHandlers({store:()=>retail,session:async()=>null,origins:[origin]});
  const get=()=>api.customer(new Request(`${origin}/api/store/catalogue/${product.seo!.slug}`),["catalogue",product.seo!.slug]);
  let response=await get();assert.equal(response.status,200);let body=await response.json();assert.equal(body.product.details.mrp,800);assert.equal(body.product.seo.slug,product.seo!.slug);
  await catalog.update(product.id,{...product,archived:true},admin.id);assert.equal((await get()).status,404);
  product=await current();await catalog.update(product.id,{...product,archived:false,status:"Draft"},admin.id);assert.equal((await get()).status,404);
  assert.equal((await api.customer(new Request(`${origin}/api/store/catalogue/missing`),["catalogue","missing"])).status,404);
});
