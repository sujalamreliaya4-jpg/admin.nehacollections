import type { Period,Product } from "./data.ts";
import type { CustomerData } from "./customers.ts";
import type { AnalyticsSnapshot } from "./commerce-analytics.ts";

export function percentageChange(current:number,previous:number){return previous>0?(current-previous)/previous*100:current===0?0:null;}
export function sparklineValues(values:number[]){const safe=values.length>1?values:[values[0]??0,values[0]??0],max=Math.max(1,...safe.filter(Number.isFinite));return safe.map(value=>(Number.isFinite(value)?value:0)/max*.85);}
export function productCreationTrend(products:(Product&{createdAt:string})[],now:Date,status?:Product["status"]){
  return Array.from({length:10},(_,i)=>{const end=new Date(now);end.setUTCHours(23,59,59,999);end.setUTCDate(end.getUTCDate()-(9-i));const start=+end-86400000;return products.filter(p=>(!status||p.status===status)&&Date.parse(p.createdAt)>start&&Date.parse(p.createdAt)<=+end).length;});
}
export function customerTrend(data:CustomerData,dates:string[],kind:"total"|"new"|"referrals"){
  return dates.map(date=>data.customers.filter(customer=>(kind!=="referrals"||!!customer.referrerId)&& (kind==="total"?customer.createdAt.slice(0,10)<=date:customer.createdAt.startsWith(date))).length);
}
export function returningCustomerTrend(data:CustomerData|null,analytics:Pick<AnalyticsSnapshot,"start"|"timeline">|null){
  if(!data||!analytics)return [];
  const prior=new Set(data.customers.filter(customer=>customer.createdAt<analytics.start).map(customer=>customer.id));
  return analytics.timeline.map(day=>new Set(data.logins.filter(login=>prior.has(login.customerId)&&login.at.startsWith(day.date)).map(login=>login.customerId)).size);
}
export function averageOrderTrend(analytics:Pick<AnalyticsSnapshot,"timeline">|undefined|null,period:Period){
  const groups=new Map<string,{revenue:number;orders:number}>(),start=Date.parse(analytics?.timeline[0]?.date??"1970-01-01");
  for(const day of analytics?.timeline??[]){
    const date=period==="year"?`${day.date.slice(0,7)}-01`:period==="quarter"?new Date(start+Math.floor((Date.parse(day.date)-start)/(7*86400000))*7*86400000).toISOString().slice(0,10):day.date;
    const group=groups.get(date)??{revenue:0,orders:0};group.revenue+=day.capturedPaise;group.orders+=day.orders;groups.set(date,group);
  }
  return [...groups].map(([date,group])=>({date,value:group.orders?group.revenue/100/group.orders:0}));
}
