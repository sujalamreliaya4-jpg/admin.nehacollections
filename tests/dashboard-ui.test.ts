import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync,existsSync } from "node:fs";
import { resolve,dirname,extname } from "node:path";
import { createRequire } from "node:module";
import { averageOrderTrend,percentageChange,sparklineValues,productCreationTrend,customerTrend,returningCustomerTrend } from "../lib/dashboard-ui.ts";
import { getCrmLiveData } from "../lib/crm-live.ts";
import type { CustomerData } from "../lib/customers.ts";
import type { AnalyticsSnapshot } from "../lib/commerce-analytics.ts";
import { getDemoAnalytics } from "../lib/demo-analytics.ts";
import { createDemoCustomerData } from "../lib/customers.ts";
import { emptyShipment, fulfillmentStatuses } from "../lib/retail.ts";
import { emptyProductDetails } from "../lib/product-details.ts";
import type { RetailOrder } from "../lib/retail.ts";

const now="2026-11-30T12:00:00.000Z";
const customers:CustomerData={source:"live",asOf:now,customers:[
  {id:"CUS-old",name:"Old",email:"old@example.test",country:"India",createdAt:"2026-10-01T00:00:00Z",lastLoginAt:now,lastSeenAt:now,referrerId:null},
  {id:"CUS-new",name:"New",email:"new@example.test",country:"India",createdAt:"2026-11-30T00:00:00Z",lastLoginAt:null,lastSeenAt:null,referrerId:"CUS-old"},
],orders:[],logins:[{id:"login1",customerId:"CUS-old",at:now},{id:"login2",customerId:"CUS-old",at:now}]};
const analytics:AnalyticsSnapshot={source:"database",asOf:now,start:"2026-11-01T00:00:00.000Z",summary:{paidUnits:3,capturedPaise:13000,refundedPaise:1000,netPaise:12000,paidOrders:1,pendingOrders:0,customers:2,newCustomers:1,activeCustomers:1,products:1},timeline:[{date:"2026-11-30",capturedPaise:13000,refundedPaise:1000,orders:1,customers:1}],topProducts:[{id:"p1",name:"Design",orders:1,revenuePaise:13000}],categorySales:[{category:"Hotfix",sales:1,revenuePaise:13000}],geography:[{country:"India",revenuePaise:13000}]};

test("restored sparklines stay finite for empty, zero, single and invalid series",()=>{
  for(const values of[[],[0],[0,0,0],[NaN,Infinity,0],[1,3,2]]){const result=sparklineValues(values);assert.ok(result.length>=2);assert.ok(result.every(Number.isFinite));}
  assert.equal(percentageChange(0,0),0);assert.equal(percentageChange(10,0),null);assert.equal(percentageChange(150,100),50);
});

test("summary mini charts use saved creation/login records without invented activity",()=>{
  const dates=["2026-11-29","2026-11-30"];
  assert.deepEqual(customerTrend(customers,dates,"total"),[1,2]);assert.deepEqual(customerTrend(customers,dates,"new"),[0,1]);assert.deepEqual(customerTrend(customers,dates,"referrals"),[0,1]);
  assert.deepEqual(returningCustomerTrend(customers,analytics),[1]);
  const products=[{id:"p",name:"Design",category:"Hotfix",price:10,status:"Published" as const,sales:0,color:"blue",createdAt:now}];
  assert.equal(productCreationTrend(products,new Date(now)).at(-1),1);assert.equal(productCreationTrend(products,new Date(now),"Draft").reduce((sum,n)=>sum+n,0),0);
});

test("CRM retains its original model/layout with actual INR revenue and unavailable deal/lead data",()=>{
  const crm=getCrmLiveData(analytics);assert.equal(crm.revenue[0].actual,130);assert.equal(crm.geographic.find(row=>row.region==="Asia Pacific")?.revenue,130);
  assert.equal(crm.pipeline.reduce((sum,row)=>sum+row.count,0),0);assert.equal(crm.actions.length,0);assert.equal(crm.leadVelocity.trend.length,0);assert.equal(crm.winRate.totalDeals,0);
  assert.equal(getCrmLiveData({...analytics,geography:[{country:"Unknown",revenuePaise:2000}]}).geographic.find(row=>row.region==="Other")?.revenue,20);
});

test("quarter/year order charts use weighted averages and bounded groups instead of hundreds of overflowing bars",()=>{
  const data={...analytics,timeline:[{date:"2026-11-29",capturedPaise:10000,refundedPaise:0,orders:1,customers:0},{date:"2026-11-30",capturedPaise:90000,refundedPaise:0,orders:3,customers:0}]};
  assert.deepEqual(averageOrderTrend(data,"month").map(point=>point.value),[100,300]);assert.equal(averageOrderTrend(data,"quarter")[0].value,250);assert.deepEqual(averageOrderTrend(data,"year"),[{date:"2026-11-01",value:250}]);assert.deepEqual(averageOrderTrend(null,"year"),[]);
});

const require=createRequire(import.meta.url),swc=require("next/dist/build/swc") as {transformSync:(source:string,options:unknown)=>{code:string}};
const cache=new Map<string,{exports:Record<string,unknown>}>();
function componentModule(path:string):Record<string,unknown>{
  const file=[path,`${path}.tsx`,`${path}.ts`,`${path}.json`].find(candidate=>existsSync(candidate));if(!file)throw new Error(`Missing component module ${path}`);
  if(extname(file)===".json")return JSON.parse(readFileSync(file,"utf8"));
  if(cache.has(file))return cache.get(file)!.exports;
  const module={exports:{} as Record<string,unknown>};cache.set(file,module);
  const {code}=swc.transformSync(readFileSync(file,"utf8"),{filename:file,jsc:{parser:{syntax:"typescript",tsx:file.endsWith(".tsx")},target:"es2022",transform:{react:{runtime:"automatic"}}},module:{type:"commonjs"}});
  const localRequire=(name:string):unknown=>{if(name==="server-only")throw new Error("Client layout must not import server-only code.");return name.startsWith(".")?componentModule(resolve(dirname(file),name)):require(name);};
  new Function("require","module","exports",code)(localRequire,module,module.exports);return module.exports;
}
const React=require("react") as typeof import("react"),{renderToStaticMarkup}=require("react-dom/server") as typeof import("react-dom/server");

test("sales dashboard markup retains all original widgets, grid classes and controls",()=>{
  const {SalesDashboardContent}=componentModule(resolve("app/live-analytics.tsx"));
  const props={name:"Admin",data:{...analytics,previous:analytics},customers,categories:["Hotfix","Embroidery"],period:"month",comparison:true,onPeriod:()=>{},onComparison:()=>{},onExport:()=>{},onReload:()=>{}};
  const html=renderToStaticMarkup(React.createElement(SalesDashboardContent as import("react").ComponentType<typeof props>,props));
  for(const label of["Hey, Admin","Average Order Value","Items per Order","Average Revenue","Total Customers","Revenue &amp; Orders","Top Selling Categories","Average Order Value","Customer Segmentation","Traffic Analysis","Top Performing Campaigns"])assert.ok(html.includes(label),label);
  assert.ok(html.includes("<p>Total Customers</p><h2>2</h2>"));assert.ok(!html.includes("Expense Total"));assert.ok(!html.includes("Expense data not connected"));
  assert.ok(html.includes('class="sales-category-table" role="region" aria-label="Category sales" tabindex="0"'));
  for(const name of["metrics-grid","dashboard-grid","revenue-card","categories-card","average-card","segmentation-card","traffic-card","campaign-card"])assert.ok(html.includes(`class="${name}"`)||html.includes(` ${name}"`),name);
  assert.ok(html.includes('role="switch"'));assert.ok(html.includes('aria-label="Time range"'));assert.ok(!/NaN|Infinity/.test(html));assert.ok(!html.includes("Captured revenue</span>"));
});

test("empty live customer overview preserves all four original summaries and mini charts",()=>{
  const component=componentModule(resolve("app/customer-overview.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{data:{source:"live",asOf:now,customers:[],orders:[],logins:[]},period:"month",onExport:()=>{},onAddCustomer:()=>{}}));
  for(const label of["Total Customer","New Customer","Order Revenue","Referral"])assert.ok(html.includes(label));
  assert.equal((html.match(/class="customer-summary-sparkline"/g)??[]).length,4);assert.ok(!/NaN|Infinity/.test(html));
});

test("tracking renders saved events/current status, handles exceptions, and escapes customer content",()=>{
  const component=componentModule(resolve("app/order-tracking.tsx")).default as import("react").ComponentType<{order:RetailOrder;admin?:boolean}>;
  const order:RetailOrder={id:"NC-DEMO-001",customerId:"customer",customerName:"Demo",email:"demo@example.test",address:{name:"<script>customer</script>",phone:"9876543210",line1:"Demo street",line2:"",city:"Surat",state:"Gujarat",pin:"395001"},items:[{productId:"product",name:"Cotton",sku:"DEMO-1",quantity:2,unitPaise:50000}],subtotalPaise:100000,shippingPaise:0,totalPaise:100000,status:"New",paymentStatus:"Pending",paymentReference:"",shipment:emptyShipment,createdAt:now,updatedAt:now,version:1,history:[{at:now,detail:"Customer order placed; stock reserved."}]};
  for(const status of fulfillmentStatuses){
    const html=renderToStaticMarkup(React.createElement(component,{order:{...order,status},admin:true}));
    assert.ok(html.includes(`<h2>${status}</h2>`));assert.ok(html.includes("Tracking history"));assert.ok(html.includes("Customer order placed; stock reserved."));
    assert.ok(html.includes("Not assigned yet"));assert.ok(html.includes("Demo tracking"));assert.ok(html.includes("&lt;script&gt;customer"));assert.ok(!html.includes("<script>customer"));assert.ok(html.includes('href="/#orders"'));assert.ok(!html.includes("Track with courier"));
    if(status==="Cancelled")assert.ok(html.includes("This order was cancelled"));
    if(status==="Delivery failed")assert.ok(html.includes("delivery attempt failed"));
  }
  const html=renderToStaticMarkup(React.createElement(component,{order:{...order,id:"NC-real",shipment:{...emptyShipment,courier:"Courier",awb:"AWB-123",trackingUrl:"https://courier.example.test/track"}}}));
  assert.ok(html.includes("Track with courier"));assert.ok(html.includes('href="/shop"'));assert.ok(!html.includes("Demo tracking"));
});

test("demo sales cards retain sample values/campaigns and the donut has a replayable smooth reveal",()=>{
  const {SalesDashboardContent}=componentModule(resolve("app/live-analytics.tsx"));
  const props={name:"Admin",data:getDemoAnalytics("month",new Date(now)),customers:createDemoCustomerData(new Date(now)),categories:["Hotfix","Embroidery","Jacquard","Beads"],period:"month",comparison:true,onPeriod:()=>{},onComparison:()=>{},onExport:()=>{},onReload:()=>{}};
  const html=renderToStaticMarkup(React.createElement(SalesDashboardContent as import("react").ComponentType<typeof props>,props));
  for(const label of["2.4","42.3%","Festive Collection Search","Studio Pass Retargeting","3552","1225","965"])assert.ok(html.includes(label),label);
  assert.ok(html.includes('class="category-reveal"'));assert.ok(html.includes('pathLength="1"'));assert.ok(html.includes('<mask'));assert.equal((html.match(/class="donut-slice"/g)??[]).length,4);
  assert.ok(!/NaN|Infinity/.test(html));assert.ok(!html.includes("No campaign data yet"));
  assert.ok(html.includes('aria-label="Pause Festive Collection Search"'));assert.ok(html.includes('aria-label="Start Discover All in One Admin"'));
  assert.ok(html.includes('<span>Pause</span>'));assert.ok(html.includes('<span>Start</span>'));
  const css=readFileSync(resolve("app/globals.css"),"utf8");
  assert.match(css,/\.category-reveal\s*\{\s*animation: category-reveal 1500ms ease both/);
  assert.match(css,/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.category-reveal \{ animation: none/);
});

test("sales charts retain controls across periods and comparison states without inventing live traffic",()=>{
  const {SalesDashboardContent}=componentModule(resolve("app/live-analytics.tsx"));
  for(const period of ["week","month","quarter","year"] as const)for(const comparison of [false,true]){
    const props={name:"Admin",data:getDemoAnalytics(period,new Date(now)),customers:createDemoCustomerData(new Date(now)),categories:[],period,comparison,onPeriod:()=>{},onComparison:()=>{},onExport:()=>{},onReload:()=>{}};
    const html=renderToStaticMarkup(React.createElement(SalesDashboardContent as import("react").ComponentType<typeof props>,props));
    for(const label of ["Revenue across the selected period","Daily average paid order value","New and returning customer activity","Daily demo website sessions"])assert.ok(html.includes(`aria-label="${label}"`));
    assert.ok(html.includes(`aria-checked="${comparison}"`));assert.ok(html.includes('aria-label="Time range"'));assert.ok(!/NaN|Infinity|undefined/.test(html));
    const empty=renderToStaticMarkup(React.createElement(SalesDashboardContent as import("react").ComponentType<Record<string,unknown>>,{...props,data:{...analytics,timeline:[],categorySales:[]},customers:null}));
    assert.ok(empty.includes("Website traffic not connected"));assert.ok(!empty.includes("Daily demo website sessions"));assert.ok(!/NaN|Infinity/.test(empty));
  }
});

test("category rings handle zero, tiny and single-category slices and retain category links",()=>{
  const {SalesDashboardContent}=componentModule(resolve("app/live-analytics.tsx"));
  for(const counts of [[0,0],[1,1000000],[3]]){
    const categorySales=counts.map((sales,index)=>({category:`Category ${index}`,sales,revenuePaise:sales*100}));
    const props={name:"Admin",data:{...analytics,categorySales},customers:null,categories:[],period:"month",comparison:false,onPeriod:()=>{},onComparison:()=>{},onExport:()=>{},onCategory:()=>{},onReload:()=>{}};
    const html=renderToStaticMarkup(React.createElement(SalesDashboardContent as import("react").ComponentType<typeof props>,props));
    assert.equal((html.match(/class="donut-slice"/g)??[]).length,counts.filter(Boolean).length);
    assert.ok(!/NaN|Infinity/.test(html));assert.ok(html.includes("Category 0</button>"));
    if(counts.every(count=>!count))assert.ok(html.includes("No category sales yet"));
  }
});

test("single-store shell preserves the original dashboard design with physical-store navigation",()=>{
  const component=componentModule(resolve("app/admin-workspace.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{user:{name:"Owner",email:"owner@example.test"}}));
  for(const link of["#products","#collections","#inventory","#shipping","#orders","#customers","#customer-dashboard","#payment-transactions","#analytics","#settings"])assert.ok(html.includes(`href="${link}"`),link);
  for(const label of["Hey, Owner","Revenue &amp; Orders","Top Selling Categories","Average Order Value","Customer Segmentation","Traffic Analysis","Top Performing Campaigns"])assert.ok(html.includes(label),label);
  for(const link of["#all-sellers","#seller-kyc","#licenses"])assert.ok(!html.includes(`href="${link}"`),link);
  for(const layout of["metrics-grid","dashboard-grid","revenue-card","categories-card","average-card","segmentation-card","traffic-card","campaign-card"])assert.ok(html.includes(layout),layout);
  assert.ok(!html.includes("NaN"));
  assert.ok(html.includes('title="Neha Admin dashboard"'));assert.ok(html.includes('Neha <b>Admin</b>'));
  assert.ok(!html.includes("Metusk Admin"));
  assert.ok(html.includes("Website not connected"));assert.ok(!html.includes('href="/shop"'));
});

test("SEO fields render stored values, accessible hints and a text-only search preview",()=>{
  const component=componentModule(resolve("app/seo-fields.tsx")).default;
  const seo={title:'Wedding <script>alert(1)</script>',description:"Floral wedding invitations",slug:"wedding-design",imageAlt:"Blue floral invitation"};
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{name:"Wedding",seo,kind:"products"}));
  for(const field of["seoTitle","seoDescription","seoSlug","seoImageAlt"])assert.ok(html.includes(`name="${field}"`));
  assert.ok(html.includes('aria-label="Google search result preview"'));assert.ok(html.includes("your-store.com"));assert.ok(html.includes("products › wedding-design"));
  assert.ok(html.includes("Wedding &lt;script&gt;alert(1)&lt;/script&gt;"));assert.ok(!html.includes("<script>"));assert.ok(html.includes('aria-describedby='));
});

test("CRM keeps its Configure drawer and original two-column loading geometry",()=>{
  const component=componentModule(resolve("app/customer-dashboard.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{data:customers,filters:{timeHorizon:"month",teamSelection:"all",pipelineStages:{prospecting:true,qualified:true,negotiation:true,closedWon:true},applyProbabilityWeighting:false,highlightStalledDeals:false,currency:"INR"},onConfigure:()=>{},onReport:()=>{}}));
  assert.ok(html.includes("CRM Dashboard"));assert.ok(html.includes("Configure"));assert.ok(html.includes('class="ncrm-layout"'));assert.ok(html.includes('class="ncrm-main"'));assert.ok(html.includes('class="ncrm-side"'));
});

test("payment, licence and KYC pages keep their existing headings, actions and summary patterns",()=>{
  const payment=componentModule(resolve("app/payments.tsx")).default;
  for(const [view,heading] of[["payments","Payments"],["payment-transactions","Transactions"],["payment-refunds","Refunds"],["payment-invoices","Invoices"]]){
    const html=renderToStaticMarkup(React.createElement(payment as import("react").ComponentType<Record<string,unknown>>,{view,service:null,merchant:"All in One Admin",onNavigate:()=>{},onViewOrder:()=>{},onViewCustomer:()=>{},onExport:()=>{},onToast:()=>{}}));
    assert.ok(html.includes(`<h1>${heading}</h1>`));assert.ok(html.includes("Refresh"));assert.ok(html.includes("Export data"));
  }
  const licence=componentModule(resolve("app/licenses.tsx")).default;
  const props={data:{source:"live",asOf:now,customers:[],orders:[],logins:[]},store:{source:"live",defaultPackageId:"standard",packages:[{id:"standard",name:"Standard",validityDays:30,active:true}],keys:[]},onChange:()=>{},onNavigate:()=>{},onCustomer:()=>{},onOrder:()=>{},onExport:()=>{},onToast:()=>{}};
  for(const [view,heading] of[["licenses","Licence Keys"],["license-packages","Licence Packages"]]){
    const html=renderToStaticMarkup(React.createElement(licence as import("react").ComponentType<Record<string,unknown>>,{...props,view}));assert.ok(html.includes(`<h1>${heading}</h1>`));assert.ok(!/NaN|Infinity/.test(html));
  }
  const kyc=componentModule(resolve("app/seller-kyc-admin.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(kyc as import("react").ComponentType<Record<string,unknown>>,{onToast:()=>{}}));assert.ok(html.includes("Seller KYC"));assert.ok(html.includes("kyc-review-summary"));assert.ok(html.includes("payment-stat-icon amber"));assert.ok(html.includes("payment-stat-icon green"));
});

test("product editor exposes requested physical fields and retains house form controls",()=>{
  const component=componentModule(resolve("app/product-editor.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{product:null,categories:["Kurtis"],catalogReady:true,saving:false,error:"",onSubmit:()=>{},onCancel:()=>{},onUploading:()=>{}}));
  for(const label of["Product images","Full product description","Fabric / material","Wash / care instructions","MRP (INR","Sizes &amp; colors","Add size / color option","Size chart","Weight (grams)","Low-stock alert at"])assert.ok(html.includes(label),label);
  assert.ok(html.includes('accept="image/jpeg,image/png,image/webp"'));assert.ok(html.includes('name="details"'));assert.ok(html.includes('name="variants"'));
  assert.ok(html.includes("Pricing &amp; inventory"));
  assert.ok(html.includes('name="price"'));assert.ok(html.includes('name="stock"'));
  assert.ok(html.includes('aria-label="Upload product photos"'));
  assert.ok(!html.includes('class="data-table product-variant-table"'));
  assert.ok(!html.includes('class="data-table product-size-table"'));
  assert.equal((html.match(/<details class="card product-composer-section"[^>]*>/g)??[]).length,4);
  for(const field of["name","category","sku","price","stock","status"])assert.ok(html.includes(`name="${field}"`),field);
  assert.ok(html.includes('value="" disabled="" selected="">Choose a category'));
  assert.ok(html.indexOf('name="name"') < html.indexOf('name="price"'));
  assert.ok(html.includes('class="product-composer-header"'));
});

test("editing a product exposes saved options and size chart and preserves pricing and serialized details",()=>{
  const component=componentModule(resolve("app/product-editor.tsx")).default;
  const details={...emptyProductDetails,mrp:699,description:"Cotton kurti",sizeChart:{unit:"cm",columns:["Size","Bust"],rows:[["M","92"]]}};
  const variants=[{id:"PV-one",size:"M",color:"Blue",sku:"NC-M",price:499,mrp:699,stock:7}];
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{product:{name:"Cotton kurti",category:"Kurtis",sku:"NC-K001",price:499,stock:999,details,variants},categories:["Kurtis"],catalogReady:true,saving:false,error:"",onSubmit:()=>{},onCancel:()=>{},onUploading:()=>{}}));
  assert.ok(html.includes('name="price"'));assert.ok(html.includes('value="499"'));
  assert.ok(/<input(?=[^>]*name="stock")(?=[^>]*readonly="")[^>]*>/i.test(html));
  assert.ok(html.includes('value="699"'));assert.ok(html.includes('aria-label="Variant sku PV-one"'));
  assert.ok(html.includes('aria-label="Size chart row 1 column 2"'));assert.ok(html.includes('value="92"'));
  assert.ok(html.includes('&quot;description&quot;:&quot;Cotton kurti&quot;'));
  assert.ok(html.includes('&quot;sku&quot;:&quot;NC-M&quot;'));
  assert.equal((html.match(/<details class="card product-composer-section" open="">/g)??[]).length,2);
  assert.ok(/<input(?=[^>]*name="stock")(?=[^>]*value="7")[^>]*>/i.test(html));
  assert.ok(html.includes('class="product-option-fields"'));
});


test("product save failures remain visible and pending saves disable form controls",()=>{
  const component=componentModule(resolve("app/product-editor.tsx")).default;
  const html=renderToStaticMarkup(React.createElement(component as import("react").ComponentType<Record<string,unknown>>,{product:null,categories:["Kurtis"],catalogReady:true,saving:true,error:"That SKU already exists. <script>",onSubmit:()=>{},onCancel:()=>{},onUploading:()=>{}}));
  assert.ok(html.includes('role="alert"'));assert.ok(html.includes('That SKU already exists. &lt;script&gt;'));
  assert.ok(!html.includes('<script>'));assert.ok(html.includes('Saving…'));assert.ok(html.includes('aria-busy="true"'));
  assert.ok(/<fieldset[^>]*disabled=""/.test(html));
});
