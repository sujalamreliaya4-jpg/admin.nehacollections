import type { CommerceSnapshot } from "./commerce";
import { isLicenseStore } from "./licenses.ts";
import type { CustomerData } from "./customers";

export async function commerceRequest<T>(path:string,body?:unknown,method="POST"):Promise<T>{
  const response=await fetch(path,{method:body===undefined?"GET":method,credentials:"same-origin",cache:"no-store",...(body===undefined?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
  const data:unknown=await response.json();if(!response.ok)throw new Error(data&&typeof data==="object"&&"error"in data?String(data.error):`Request failed (${response.status}).`);return data as T;
}
export function isLiveCustomerData(value:unknown):value is CustomerData{
  if(!value||typeof value!=="object")return false;const data=value as CustomerData,validDate=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v));
  return data.source==="live"&&validDate(data.asOf)&&Array.isArray(data.customers)&&data.customers.every(c=>c&&typeof c.id==="string"&&typeof c.name==="string"&&typeof c.email==="string"&&typeof c.country==="string"&&validDate(c.createdAt)&&(c.lastLoginAt===null||validDate(c.lastLoginAt))&&(c.lastSeenAt===null||validDate(c.lastSeenAt)))&&new Set(data.customers.map(c=>c.id)).size===data.customers.length&&Array.isArray(data.orders)&&data.orders.every(o=>o&&typeof o.id==="string"&&typeof o.productId==="string"&&data.customers.some(c=>c.id===o.customerId)&&typeof o.customer==="string"&&typeof o.product==="string"&&typeof o.email==="string"&&Number.isFinite(o.amount)&&o.amount>=0&&(o.refundedAmount===undefined||Number.isFinite(o.refundedAmount)&&o.refundedAmount>=0&&o.refundedAmount<=o.amount)&&validDate(o.date)&&["Paid","Pending","Refunded"].includes(o.status))&&new Set(data.orders.map(o=>o.id)).size===data.orders.length&&Array.isArray(data.logins)&&data.logins.every(l=>l&&typeof l.id==="string"&&data.customers.some(c=>c.id===l.customerId)&&validDate(l.at));
}
export function isCommerceSnapshot(value:unknown):value is CommerceSnapshot{
  if(!value||typeof value!=="object")return false;const s=value as CommerceSnapshot;return s.source==="database"&&isLiveCustomerData(s.customers)&&isLicenseStore(s.licenses)&&s.licenses.source==="live"&&typeof s.csrfToken==="string"&&/^[a-f0-9]{64}$/.test(s.csrfToken)&&!!s.gateway&&typeof s.gateway.configured==="boolean"&&["test","live","unconfigured"].includes(s.gateway.mode);
}
