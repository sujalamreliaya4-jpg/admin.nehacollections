import { CommerceError } from "./commerce.ts";
import { query } from "./commerce-db.ts";
import type { CommerceStore } from "./commerce-store.ts";
import type { RetailItem } from "./retail.ts";

export type AnalyticsSnapshot = {source:"database";asOf:string;start:string;summary:{paidUnits?:number;totalOrders?:number;capturedPaise:number;refundedPaise:number;netPaise:number;paidOrders:number;pendingOrders:number;customers:number;newCustomers:number;activeCustomers:number;products:number};timeline:{date:string;capturedPaise:number;refundedPaise:number;orders:number;customers:number}[];topProducts:{id:string;name:string;orders:number;revenuePaise:number}[];categorySales?:{category:string;sales:number;revenuePaise:number}[];geography?:{country:string;revenuePaise:number}[]};
export async function commerceAnalytics(store: CommerceStore, period = "month", now = new Date()): Promise<AnalyticsSnapshot> {
  if (!["week", "month", "quarter", "year"].includes(period)) throw new CommerceError("Choose week, month, quarter or year.");
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (period === "week") start.setUTCDate(now.getUTCDate() - ((now.getUTCDay()+6)%7));
  if (period === "quarter") start.setUTCMonth(Math.floor(now.getUTCMonth()/3)*3);
  if (period === "year") start.setUTCMonth(0);
  return store.db.run(async c => {
    const captures = await query<{product_id:string;product_name:string;amount_paise:number;paid_at:string;category:string;country:string}>(c,"SELECT o.product_id,o.product_name,o.amount_paise,p.paid_at,c.category,u.country FROM metusk_order o JOIN metusk_payment p ON p.order_id=o.id JOIN metusk_catalog_product c ON c.id=o.product_id JOIN metusk_customer u ON u.id=o.customer_id WHERE p.paid_at>=$1 AND p.paid_at<=$2",[start.toISOString(),now.toISOString()]);
    const physical = await query<{id:string;items:string;total_paise:number;paid_at:string;country:string}>(c,"SELECT o.id,o.items,o.total_paise,o.paid_at,u.country FROM neha_order o JOIN metusk_customer u ON u.id=o.customer_id WHERE o.payment_status='Paid' AND o.status<>'Cancelled' AND o.paid_at>=$1 AND o.paid_at<=$2",[start.toISOString(),now.toISOString()]);
    const refunds = await query<{amount_paise:number;created_at:string}>(c,"SELECT amount_paise,created_at FROM metusk_refund WHERE created_at>=$1 AND created_at<=$2",[start.toISOString(),now.toISOString()]);
    const customers = await query<{created_at:string;last_seen_at:string|null}>(c,"SELECT created_at,last_seen_at FROM metusk_customer");
    const products = await query<{id:string;category:string}>(c,"SELECT id,category FROM metusk_catalog_product");
    const [pending] = await query<{total:number}>(c,"SELECT (SELECT COUNT(*) FROM metusk_order WHERE status='Pending')+(SELECT COUNT(*) FROM neha_order WHERE payment_status='Pending' AND status<>'Cancelled') AS total");
    const [placed] = await query<{total:number}>(c,"SELECT (SELECT COUNT(*) FROM metusk_order WHERE created_at>=$1 AND created_at<=$2)+(SELECT COUNT(*) FROM neha_order WHERE status<>'Cancelled' AND created_at>=$1 AND created_at<=$2) AS total",[start.toISOString(),now.toISOString()]);
    const timeline: AnalyticsSnapshot["timeline"] = [];
    for (const cursor = new Date(start); +cursor <= +now; cursor.setUTCDate(cursor.getUTCDate()+1)) {
      const date = cursor.toISOString().slice(0,10), paid = captures.filter(p => p.paid_at.startsWith(date)), retailPaid = physical.filter(p => p.paid_at.startsWith(date));
      timeline.push({date,capturedPaise:paid.reduce((sum,p)=>sum+p.amount_paise,0)+retailPaid.reduce((sum,p)=>sum+p.total_paise,0),refundedPaise:refunds.filter(r=>r.created_at.startsWith(date)).reduce((sum,r)=>sum+r.amount_paise,0),orders:paid.length+retailPaid.length,customers:customers.filter(p=>p.created_at.startsWith(date)).length});
    }
    const top = new Map<string, AnalyticsSnapshot["topProducts"][number]>(), categories = new Map<string,{category:string;sales:number;revenuePaise:number}>(), geography = new Map<string,number>();
    function sale(id:string, name:string, category:string, amount:number, quantity:number) {
      const product = top.get(id) ?? {id,name,orders:0,revenuePaise:0}; product.orders++; product.revenuePaise += amount; top.set(id,product);
      const row = categories.get(category) ?? {category,sales:0,revenuePaise:0}; row.sales += quantity; row.revenuePaise += amount; categories.set(category,row);
    }
    for (const capture of captures) {
      sale(capture.product_id,capture.product_name,capture.category,capture.amount_paise,1);
      geography.set(capture.country,(geography.get(capture.country)??0)+capture.amount_paise);
    }
    let paidUnits = captures.length;
    for (const order of physical) {
      // Shipping is included in order receipts, but excluded from product/category merchandise revenue.
      for (const item of JSON.parse(order.items) as RetailItem[]) { paidUnits += item.quantity; sale(item.productId,item.name,products.find(product=>product.id===item.productId)?.category??"Other",item.unitPaise*item.quantity,item.quantity); }
      geography.set(order.country,(geography.get(order.country)??0)+order.total_paise);
    }
    const capturedPaise = captures.reduce((sum,p)=>sum+p.amount_paise,0)+physical.reduce((sum,p)=>sum+p.total_paise,0), refundedPaise = refunds.reduce((sum,r)=>sum+r.amount_paise,0);
    return {source:"database",asOf:now.toISOString(),start:start.toISOString(),summary:{paidUnits,totalOrders:Number(placed.total),capturedPaise,refundedPaise,netPaise:capturedPaise-refundedPaise,paidOrders:captures.length+physical.length,pendingOrders:Number(pending.total),customers:customers.length,newCustomers:customers.filter(p=>Date.parse(p.created_at)>=+start&&Date.parse(p.created_at)<=+now).length,activeCustomers:customers.filter(p=>p.last_seen_at&&Date.parse(p.last_seen_at)>=+now-300000&&Date.parse(p.last_seen_at)<=+now).length,products:products.length},timeline,topProducts:[...top.values()].sort((a,b)=>b.revenuePaise-a.revenuePaise||a.id.localeCompare(b.id)).slice(0,10),categorySales:[...categories.values()].sort((a,b)=>b.sales-a.sales),geography:[...geography].map(([country,revenuePaise])=>({country,revenuePaise}))};
  });
}
