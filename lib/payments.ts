import type { CustomerData } from "./customers.ts";

export type PaymentStatus = "paid" | "pending" | "refunded" | "failed";
export type PaymentEvent = { id: string; orderId: string; type: "captured" | "refunded"; at: string; reason: string };
export type Payment = {
  id: string; invoiceId: string; orderId: string; customerId: string; customerName: string; email: string; product: string;
  amountPaise: number; currency: "INR"; status: PaymentStatus; method: string; reference: string;
  createdAt: string; updatedAt: string; paidAt: string | null; refundedAt: string | null; refundReason: string;
  canCapture: boolean; canRefund: boolean; history: { id: string; at: string; title: string; detail: string }[];
  items?: {name: string; sku: string; quantity: number; unitPaise: number}[];
  shippingPaise?: number;
  refunds?: { id: string; amountPaise: number; at: string; reason: string }[];
};
export type PaymentSnapshot = { source: "demo" | "live"; asOf: string; records: Payment[] };
export type PaymentRange = { from: string; to: string };
export type PaymentFilters = PaymentRange & { query: string; status: string; method: string; sort: string };
export const paymentMethods = ["UPI", "Card", "Net Banking"];
export const defaultPaymentFilters: PaymentFilters = { query: "", status: "all", method: "all", sort: "newest", from: "", to: "" };

const validDate = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
const shortText = (value: unknown, max = 500) => typeof value === "string" && value.length <= max;
export function isPayment(value: unknown): value is Payment {
  if (!value || typeof value !== "object") return false;
  const payment = value as Payment;
  return [payment.id, payment.invoiceId, payment.orderId, payment.customerId].every((id) => typeof id === "string" && /^[\w-]{1,100}$/.test(id)) &&
    [payment.customerName, payment.email, payment.product, payment.method, payment.reference, payment.refundReason].every((value) => shortText(value)) &&
    Number.isSafeInteger(payment.amountPaise) && payment.amountPaise > 0 && payment.currency === "INR" &&
    ["paid", "pending", "refunded", "failed"].includes(payment.status) && validDate(payment.createdAt) && validDate(payment.updatedAt) &&
    (payment.paidAt === null || validDate(payment.paidAt)) && (payment.refundedAt === null || validDate(payment.refundedAt)) &&
    (payment.status === "pending" || payment.status === "failed" ? payment.paidAt === null && payment.refundedAt === null : !!payment.paidAt) &&
    (payment.status !== "refunded" || !!payment.refundedAt) &&
    (payment.items === undefined ? payment.shippingPaise === undefined : Array.isArray(payment.items) && payment.items.length > 0 && payment.items.length <= 100 &&
      Number.isSafeInteger(payment.shippingPaise) && payment.shippingPaise! >= 0 && payment.items.every(item => item && shortText(item.name,100) && shortText(item.sku,80) && Number.isSafeInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 999 && Number.isSafeInteger(item.unitPaise) && item.unitPaise >= 0) &&
      payment.items.reduce((sum,item)=>sum+item.unitPaise*item.quantity,0)+payment.shippingPaise! === payment.amountPaise) &&
    (payment.refunds === undefined || Array.isArray(payment.refunds) && payment.refunds.every(refund => refund && shortText(refund.id,100) && Number.isSafeInteger(refund.amountPaise) && refund.amountPaise>0 && validDate(refund.at) && shortText(refund.reason)) && new Set(payment.refunds.map(refund=>refund.id)).size===payment.refunds.length && payment.refunds.reduce((sum,refund)=>sum+refund.amountPaise,0)<=payment.amountPaise) &&
    typeof payment.canCapture === "boolean" && (!payment.canCapture || payment.status === "pending") &&
    typeof payment.canRefund === "boolean" && (!payment.canRefund || payment.status === "paid") &&
    Array.isArray(payment.history) && payment.history.every((event) => event && shortText(event.id, 100) && validDate(event.at) && shortText(event.title) && shortText(event.detail));
}

export function isPaymentSnapshot(value: unknown): value is PaymentSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as PaymentSnapshot;
  return ["demo", "live"].includes(snapshot.source) && validDate(snapshot.asOf) && Array.isArray(snapshot.records) &&
    snapshot.records.every(isPayment) && new Set(snapshot.records.map((payment) => payment.id)).size === snapshot.records.length;
}

export function formatPaymentMoney(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);
}

export function isPaymentEvents(value: unknown): value is PaymentEvent[] {
  if (!Array.isArray(value) || value.length > 1000) return false;
  return value.every((event) => event && typeof event.id === "string" && event.id.length > 0 && event.id.length <= 100 &&
    typeof event.orderId === "string" && event.orderId.length > 0 && event.orderId.length <= 100 &&
    ["captured", "refunded"].includes(event.type) && typeof event.at === "string" && Number.isFinite(Date.parse(event.at)) &&
    typeof event.reason === "string" && event.reason.length <= 500 && (event.type !== "refunded" || event.reason.trim().length >= 3)) &&
    new Set(value.map((event) => event.id)).size === value.length;
}

export function applyDemoPaymentEvent(data: CustomerData, event: PaymentEvent): CustomerData {
  if (data.source !== "demo") throw new Error("Demo actions cannot update live payments.");
  if (!isPaymentEvents([event])) throw new Error("Enter a valid payment action and a refund reason of 3–500 characters.");
  const order = data.orders.find((item) => item.id === event.orderId);
  if (!order || !data.customers.some((customer) => customer.id === order.customerId)) throw new Error("Payment or customer not found.");
  if (!Number.isSafeInteger(Math.round(order.amount * 100)) || order.amount <= 0 || !Number.isFinite(Date.parse(order.date)) || Date.parse(order.date) > Date.parse(event.at)) throw new Error("This payment has an invalid amount or date.");
  if (event.type === "captured" && order.status !== "Pending") throw new Error("Only pending payments can be marked paid.");
  if (event.type === "refunded" && order.status !== "Paid") throw new Error("Only paid payments can be refunded. This payment may already have changed.");
  return {
    ...data, asOf: new Date(Math.max(Date.parse(data.asOf), Date.parse(event.at))).toISOString(),
    orders: data.orders.map((item) => item.id === order.id ? { ...item, status: event.type === "captured" ? "Paid" : "Refunded" } : item),
  };
}

export function restoreDemoPaymentEvents(data: CustomerData, events: unknown): CustomerData {
  if (!isPaymentEvents(events)) throw new Error("Saved payment changes are invalid.");
  return events.reduce(applyDemoPaymentEvent, data);
}

export function getDemoPaymentSnapshot(data: CustomerData, events: PaymentEvent[]): PaymentSnapshot {
  if (data.source !== "demo") throw new Error("Use the live payment service for live data.");
  const customers = new Set(data.customers.map((customer) => customer.id));
  const records: Payment[] = data.orders.filter((order) => customers.has(order.customerId) &&
    Number.isFinite(Date.parse(order.date)) && Date.parse(order.date) <= Date.parse(data.asOf) && order.amount > 0 &&
    Number.isSafeInteger(Math.round(order.amount * 100))).map((order) => {
    const history = events.filter((event) => event.orderId === order.id);
    const capture = history.find((event) => event.type === "captured");
    const refund = history.find((event) => event.type === "refunded");
    const status = order.status.toLowerCase() as PaymentStatus;
    const paidAt = status === "pending" ? null : capture?.at ?? order.date;
    const refundedAt = status === "refunded" ? refund?.at ?? order.date : null;
    const seed = [...order.id].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return {
      id: `PAY-${order.id}`, invoiceId: `INV-${order.id}`, orderId: order.id, customerId: order.customerId,
      customerName: order.customer, email: order.email, product: order.product, amountPaise: Math.round(order.amount * 100), currency: "INR",
      status, method: paymentMethods[seed % paymentMethods.length], reference: status === "pending" ? "Awaiting payment" : `DEMO-REF-${order.id}`,
      createdAt: order.date, updatedAt: history.at(-1)?.at ?? order.date, paidAt, refundedAt,
      refundReason: refund?.reason ?? (status === "refunded" ? "Demo customer refund" : ""), canCapture: status === "pending", canRefund: status === "paid",
      history: [
        { id: `created-${order.id}`, at: order.date, title: capture || status === "pending" ? "Payment initiated" : "Payment received", detail: "Demo transaction" },
        ...history.map((event) => ({ id: event.id, at: event.at, title: event.type === "captured" ? "Payment marked paid" : "Full refund recorded", detail: event.reason || "Demo payment confirmed" })),
        ...(!refund && status === "refunded" ? [{ id: `refund-${order.id}`, at: order.date, title: "Full refund recorded", detail: "Demo customer refund" }] : []),
      ],
    };
  });
  return { source: "demo", asOf: data.asOf, records };
}

const inRange = (date: string | null, range: PaymentRange) => !!date && (!range.from || date.slice(0, 10) >= range.from) && (!range.to || date.slice(0, 10) <= range.to);
export function paymentRefunds(payment:Payment){return payment.refunds??(payment.status==="refunded"&&payment.refundedAt?[{id:`${payment.id}-refund`,amountPaise:payment.amountPaise,at:payment.refundedAt,reason:payment.refundReason}]:[]);}
export function paymentRefundTotal(payment:Payment){return paymentRefunds(payment).reduce((sum,refund)=>sum+refund.amountPaise,0);}

export function filterPayments(records: Payment[], filters: PaymentFilters, refundsOnly = false) {
  const query = filters.query.trim().toLowerCase();
  return records.filter((payment) => (!refundsOnly || paymentRefunds(payment).some(refund=>inRange(refund.at,filters))) &&
    (filters.status === "all" || payment.status === filters.status) && (filters.method === "all" || payment.method === filters.method) &&
    (refundsOnly || inRange(payment.createdAt, filters)) &&
    `${payment.id} ${payment.invoiceId} ${payment.orderId} ${payment.customerId} ${payment.customerName} ${payment.email} ${payment.reference}`.toLowerCase().includes(query))
    .sort((a, b) => filters.sort === "highest" ? b.amountPaise - a.amountPaise || a.id.localeCompare(b.id) :
      filters.sort === "oldest" ? a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id) : b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export function getPaymentSummary(records: Payment[], range: PaymentRange) {
  const collected = records.filter((payment) => inRange(payment.paidAt, range));
  const refunded = records.flatMap(paymentRefunds).filter(refund=>inRange(refund.at,range));
  const pending = records.filter((payment) => payment.status === "pending" && inRange(payment.createdAt, range));
  const sum = (items: Payment[]) => items.reduce((total, payment) => total + payment.amountPaise, 0);
  const refundedPaise=refunded.reduce((total,refund)=>total+refund.amountPaise,0);
  return { collectedPaise: sum(collected), refundedPaise, pendingPaise: sum(pending), netPaise: sum(collected) - refundedPaise, collectedCount: collected.length, refundCount: refunded.length, pendingCount: pending.length };
}

export function getPaymentRange(days: number, asOf: string): PaymentRange {
  if (!Number.isInteger(days) || days < 1 || days > 365 || !Number.isFinite(Date.parse(asOf))) throw new Error("Invalid payment date range.");
  const to = new Date(asOf);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - days + 1);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function getPaymentTrend(records: Payment[], range: PaymentRange) {
  const rows: { date: string; label: string; collected: number; refunded: number }[] = [];
  const from = Date.parse(`${range.from}T00:00:00Z`);
  const to = Date.parse(`${range.to}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to || (to - from) / 86400000 > 365) return rows;
  for (let cursor = new Date(`${range.from}T00:00:00Z`); cursor.toISOString().slice(0, 10) <= range.to; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = cursor.toISOString().slice(0, 10);
    const summary = getPaymentSummary(records, { from: day, to: day });
    rows.push({ date: day, label: new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(cursor), collected: summary.collectedPaise / 100, refunded: summary.refundedPaise / 100 });
  }
  return rows;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export function buildPaymentInvoice(payment: Payment, merchant: string, source: PaymentSnapshot["source"]) {
  const safe = escapeHtml;
  const lines = payment.items
    ? payment.items.map(item => `<tr><td>${safe(item.name)}<br><small>${safe(item.sku)}</small></td><td>Qty ${item.quantity} × ${formatPaymentMoney(item.unitPaise)}</td><td>${formatPaymentMoney(item.quantity*item.unitPaise)}</td></tr>`).join("") + `<tr><td>Delivery charge</td><td></td><td>${formatPaymentMoney(payment.shippingPaise ?? 0)}</td></tr>`
    : `<tr><td>${safe(payment.product)}</td><td>${safe(payment.orderId)}</td><td>${formatPaymentMoney(payment.amountPaise)}</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${safe(payment.invoiceId)}</title><style>body{font:14px/1.6 Arial,sans-serif;color:#171717;margin:48px auto;max-width:760px;padding:0 24px}header{display:flex;justify-content:space-between;border-bottom:1px solid #e5e5e5;padding-bottom:24px}h1{font-size:24px;margin:0}h2{font-size:18px}p{margin:4px 0}section{margin:28px 0}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:14px 8px;border-bottom:1px solid #e5e5e5}th:last-child,td:last-child{text-align:right}.muted{color:#717680}.total{text-align:right;font-size:20px;font-weight:600}@media print{body{margin:0;max-width:none}button{display:none}@page{margin:20mm}}</style></head><body><header><div><h1>${safe(merchant)}</h1><p class="muted">${source === "demo" || payment.orderId.startsWith("NC-DEMO-") ? "Demo invoice · Not a tax invoice" : payment.status === "pending" ? "Payment pending · Not a receipt" : "Payment receipt"}</p></div><div><strong>${safe(payment.invoiceId)}</strong><p>${safe(payment.createdAt.slice(0, 10))} · UTC</p><p>${safe(payment.status.toUpperCase())}</p></div></header><section><h2>Bill to</h2><p>${safe(payment.customerName)}</p><p>${safe(payment.email)}</p><p>Customer: ${safe(payment.customerId)}</p></section><table><thead><tr><th>Product</th><th>${payment.items ? "Quantity × unit price" : "Order"}</th><th>Amount</th></tr></thead><tbody>${lines}</tbody></table><section class="total">Total: ${formatPaymentMoney(payment.amountPaise)}</section><section><p>Payment ID: ${safe(payment.id)}</p><p>Method: ${safe(payment.method)}</p><p>Reference: ${safe(payment.reference)}</p>${paymentRefunds(payment).map(refund=>`<p>Refunded: ${formatPaymentMoney(refund.amountPaise)} · ${safe(refund.at.slice(0,10))}</p><p>Reason: ${safe(refund.reason)}</p>`).join("") }</section><p class="muted">${source === "demo" || payment.orderId.startsWith("NC-DEMO-") ? "Sample payment record. No money was collected or refunded." : payment.status === "pending" ? "Payment has not been received." : "This receipt records the payment shown above."}</p><button onclick="window.print()">Print / Save PDF</button></body></html>`;
}
