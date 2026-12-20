import test from "node:test";
import assert from "node:assert/strict";
import { createDemoCustomerData, getCustomerRows } from "../lib/customers.ts";
import { applyDemoPaymentEvent, buildPaymentInvoice, defaultPaymentFilters, filterPayments, formatPaymentMoney, getDemoPaymentSnapshot, getPaymentRange, getPaymentSummary, getPaymentTrend, isPayment, isPaymentEvents, isPaymentSnapshot, restoreDemoPaymentEvents } from "../lib/payments.ts";
import type { PaymentEvent } from "../lib/payments.ts";
import { createApiPaymentService, createDemoPaymentService } from "../lib/payment-service.ts";

const now = new Date("2026-11-24T12:00:00Z");
const range = { from: "", to: "" };

test("payment records share stable order/customer IDs and reject invalid or unrelated money records", () => {
  const data = createDemoCustomerData(now);
  const snapshot = getDemoPaymentSnapshot(data, []);
  assert.equal(snapshot.source, "demo");
  assert.equal(snapshot.records.length, data.orders.length);
  assert.equal(new Set(snapshot.records.map((payment) => payment.id)).size, data.orders.length);
  for (const payment of snapshot.records) {
    const order = data.orders.find((order) => order.id === payment.orderId)!;
    assert.equal(payment.customerId, order.customerId);
    assert.equal(payment.amountPaise, Math.round(order.amount * 100));
    assert.equal(payment.status, order.status.toLowerCase());
    assert.equal(payment.canRefund, order.status === "Paid");
    assert.equal(payment.canCapture, order.status === "Pending");
  }
  const original = data.orders[0];
  data.orders = [original, ...[
    { amount: -1 }, { amount: NaN }, { amount: 0 }, { amount: Number.MAX_SAFE_INTEGER },
    { date: "invalid" }, { date: "2027-01-01" }, { customerId: "missing" },
  ].map((patch, index) => ({ ...original, id: `bad-${index}`, ...patch }))];
  assert.equal(getDemoPaymentSnapshot(data, []).records.length, 1);
  assert.throws(() => getDemoPaymentSnapshot({ ...data, source: "live" }, []));
});

test("capture and full refund update the same orders and customer earnings without changing their amount or the source", () => {
  const data = createDemoCustomerData(now);
  const before = structuredClone(data);
  const pending = data.orders.find((order) => order.status === "Pending")!;
  const customerBefore = getCustomerRows(data).find((customer) => customer.id === pending.customerId)!;
  const capture: PaymentEvent = { id: "capture", orderId: pending.id, type: "captured", at: "2026-11-24T12:01:00Z", reason: "Demo confirmation" };
  const paid = applyDemoPaymentEvent(data, capture);
  assert.equal(paid.orders.find((order) => order.id === pending.id)?.status, "Paid");
  assert.equal(getCustomerRows(paid).find((customer) => customer.id === pending.customerId)?.totalSpent, customerBefore.totalSpent + pending.amount);
  const refund: PaymentEvent = { id: "refund", orderId: pending.id, type: "refunded", at: "2026-11-24T12:02:00Z", reason: "Customer requested a refund" };
  const refunded = applyDemoPaymentEvent(paid, refund);
  assert.equal(getCustomerRows(refunded).find((customer) => customer.id === pending.customerId)?.totalSpent, customerBefore.totalSpent);
  assert.equal(refunded.orders.find((order) => order.id === pending.id)?.amount, pending.amount);
  assert.deepEqual(data, before);
  const payment = getDemoPaymentSnapshot(refunded, [capture, refund]).records.find((payment) => payment.orderId === pending.id)!;
  assert.equal(payment.paidAt, capture.at);
  assert.equal(payment.refundedAt, refund.at);
  assert.equal(payment.refundReason, refund.reason);
  assert.equal(payment.history.length, 3);
});

test("invalid transitions, duplicate refunds and malformed persisted payment changes are rejected", () => {
  const data = createDemoCustomerData(now);
  const paid = data.orders.find((order) => order.status === "Paid")!;
  const pending = data.orders.find((order) => order.status === "Pending")!;
  const event: PaymentEvent = { id: "refund", orderId: paid.id, type: "refunded", at: now.toISOString(), reason: "Duplicate purchase" };
  assert.throws(() => applyDemoPaymentEvent(data, { ...event, type: "captured" }));
  assert.throws(() => applyDemoPaymentEvent(data, { ...event, orderId: pending.id }));
  assert.throws(() => applyDemoPaymentEvent(applyDemoPaymentEvent(data, event), event));
  assert.throws(() => applyDemoPaymentEvent(data, { ...event, reason: " " }));
  assert.throws(() => applyDemoPaymentEvent(data, { ...event, reason: "x".repeat(501) }));
  assert.throws(() => applyDemoPaymentEvent(data, { ...event, orderId: "missing" }));
  assert.throws(() => applyDemoPaymentEvent({ ...data, source: "live" }, event));
  assert.ok(!isPaymentEvents([event, event]));
  assert.ok(!isPaymentEvents([{ ...event, at: "invalid" }]));
  assert.ok(!isPaymentEvents([{ ...event, type: "anything" }]));
  assert.ok(!isPaymentEvents([{ ...event, reason: null }]));
  assert.deepEqual(restoreDemoPaymentEvents(data, JSON.parse(JSON.stringify([event]))), applyDemoPaymentEvent(data, event));
  assert.throws(() => restoreDemoPaymentEvents(data, [event, { ...event, id: "another", orderId: "missing" }]));
  assert.equal(data.orders.find((order) => order.id === paid.id)?.status, "Paid");
});

test("demo service serializes actions and does not commit an update when persistence rejects it", async () => {
  const data = createDemoCustomerData(new Date(Date.now() - 60000));
  const pending = data.orders.find((order) => order.status === "Pending")!;
  const id = `PAY-${pending.id}`;
  const committed: PaymentEvent[] = [];
  const service = createDemoPaymentService(data, [], (event) => committed.push(event));
  const attempts = await Promise.allSettled([service.capture(id), service.capture(id)]);
  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  assert.equal(committed.length, 1);
  assert.equal((await service.load()).records.find((payment) => payment.id === id)?.status, "paid");
  await service.refund(id, "Customer cancellation");
  await assert.rejects(service.refund(id, "Duplicate refund"));
  assert.equal(committed.length, 2);
  const rejecting = createDemoPaymentService(data, [], () => { throw new Error("Commit failed"); });
  await assert.rejects(rejecting.capture(id), /Commit failed/);
  assert.equal((await rejecting.load()).records.find((payment) => payment.id === id)?.status, "pending");
});

test("summaries use integer paise and the actual collection/refund date across UTC boundaries", () => {
  const base = getDemoPaymentSnapshot(createDemoCustomerData(now), []).records[0];
  const records = [
    { ...base, id: "old-refund", amountPaise: 100, status: "refunded" as const, createdAt: "2026-10-01T10:00:00Z", paidAt: "2026-10-01T10:00:00Z", refundedAt: "2026-11-24T00:00:00Z" },
    { ...base, id: "new-paid", amountPaise: 120, status: "paid" as const, paidAt: "2026-11-24T23:59:59Z", refundedAt: null },
    { ...base, id: "pending", amountPaise: 30, status: "pending" as const, createdAt: "2026-11-24T10:00:00Z", paidAt: null, refundedAt: null },
  ];
  const summary = getPaymentSummary(records, { from: "2026-11-24", to: "2026-11-24" });
  assert.deepEqual(summary, { collectedPaise: 120, refundedPaise: 100, pendingPaise: 30, netPaise: 20, collectedCount: 1, refundCount: 1, pendingCount: 1 });
  assert.equal(getPaymentSummary(records, range).netPaise, 120);
  const data = createDemoCustomerData(now);
  data.orders = [{ ...data.orders[0], id: "a", amount: .1 }, { ...data.orders[0], id: "b", amount: .2 }];
  assert.equal(getPaymentSummary(getDemoPaymentSnapshot(data, []).records, range).collectedPaise, 30);
  assert.equal(formatPaymentMoney(123), "₹1.23");
  assert.deepEqual(getPaymentSummary([], range), { collectedPaise: 0, refundedPaise: 0, pendingPaise: 0, netPaise: 0, collectedCount: 0, refundCount: 0, pendingCount: 0 });
});

test("search, method, status, date filters and sorting compose without mutating the source", () => {
  const records = getDemoPaymentSnapshot(createDemoCustomerData(now), []).records;
  const payment = records.find((payment) => payment.status === "paid")!;
  const original = [...records];
  const filters = { ...defaultPaymentFilters, query: ` ${payment.id.toLowerCase()} `, method: payment.method, status: "paid", from: payment.createdAt.slice(0, 10), to: payment.createdAt.slice(0, 10) };
  assert.deepEqual(filterPayments(records, filters).map((payment) => payment.id), [payment.id]);
  assert.ok(filterPayments(records, { ...defaultPaymentFilters, query: payment.customerId }).every((item) => item.customerId === payment.customerId));
  const sorted = filterPayments(records, { ...defaultPaymentFilters, sort: "highest" });
  assert.ok(sorted.every((item, index) => !index || sorted[index - 1].amountPaise >= item.amountPaise));
  assert.ok(filterPayments(records, defaultPaymentFilters, true).every((payment) => payment.status === "refunded"));
  assert.equal(filterPayments(records, { ...defaultPaymentFilters, from: "2027-01-01", to: "2026-01-01" }).length, 0);
  assert.deepEqual(records, original);
});

test("charts fill empty days, reconcile with summaries and handle calendar or invalid ranges", () => {
  const records = getDemoPaymentSnapshot(createDemoCustomerData(now), []).records;
  const selected = getPaymentRange(7, now.toISOString());
  assert.deepEqual(selected, { from: "2026-11-18", to: "2026-11-24" });
  assert.deepEqual(getPaymentRange(2, "2024-03-01T01:00:00Z"), { from: "2024-02-29", to: "2024-03-01" });
  const trend = getPaymentTrend(records, selected);
  assert.equal(trend.length, 7);
  assert.equal(Math.round(trend.reduce((total, row) => total + row.collected, 0) * 100), getPaymentSummary(records, selected).collectedPaise);
  assert.equal(Math.round(trend.reduce((total, row) => total + row.refunded, 0) * 100), getPaymentSummary(records, selected).refundedPaise);
  assert.ok(getPaymentTrend([], selected).every((row) => row.collected === 0 && row.refunded === 0));
  assert.deepEqual(getPaymentTrend(records, { from: "bad", to: "bad" }), []);
  assert.throws(() => getPaymentRange(0, now.toISOString()));
  assert.throws(() => getPaymentRange(7, "invalid"));
});

test("downloaded invoices escape customer content and retain exact amounts, payment state and demo labeling", () => {
  const record = getDemoPaymentSnapshot(createDemoCustomerData(now), []).records[0];
  const html = buildPaymentInvoice({ ...record, customerName: '<script>alert("x")</script>', product: '<img src=x onerror="alert(1)">', amountPaise: 123, refundReason: 'A & B' }, '<b>Merchant</b>', "demo");
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&lt;b&gt;Merchant&lt;/b&gt;"));
  assert.ok(html.includes("₹1.23"));
  assert.ok(html.includes("Not a tax invoice"));
  assert.ok(html.includes(record.invoiceId));
  assert.ok(html.includes(record.status.toUpperCase()));
});

test("live API adapter keeps authenticated requests on the same origin and reuses mutation idempotency keys", async (context) => {
  const base = getDemoPaymentSnapshot(createDemoCustomerData(now), []);
  const payment = base.records.find((payment) => payment.status === "paid")!;
  const calls: { url: string; options: RequestInit }[] = [];
  context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    calls.push({ url: input, options });
    const payload = input.endsWith("/refund") ? { ...payment, status: "refunded", refundedAt: now.toISOString(), canRefund: false } : input.endsWith("/capture") ? payment : { ...base, source: "live" };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const service = createApiPaymentService("test-csrf-token");
  assert.equal((await service.load()).source, "live");
  await service.capture(payment.id);
  await service.capture(payment.id);
  await service.refund(payment.id, " Customer cancellation ");
  assert.equal(calls[0].url, "/api/admin/payments");
  assert.equal(calls[0].options.credentials, "same-origin");
  assert.equal(calls[0].options.cache, "no-store");
  assert.equal(calls[1].url, `/api/admin/payments/${payment.id}/capture`);
  assert.equal(calls[1].options.method, "POST");
  const firstHeaders = new Headers(calls[1].options.headers);
  assert.equal(firstHeaders.get("X-CSRF-Token"), "test-csrf-token");
  assert.equal(firstHeaders.get("Idempotency-Key"), new Headers(calls[2].options.headers).get("Idempotency-Key"));
  assert.deepEqual(JSON.parse(calls[3].options.body as string), { reason: "Customer cancellation" });
  assert.throws(() => createApiPaymentService(" "));
  await assert.rejects(service.refund(payment.id, " "));
  await assert.rejects(service.capture("../../bad"));
  assert.equal(calls.length, 4);
});

test("API responses must contain valid money, statuses and identity, and failures do not appear successful", async (context) => {
  const snapshot = getDemoPaymentSnapshot(createDemoCustomerData(now), []);
  assert.ok(isPaymentSnapshot(snapshot));
  const payment = snapshot.records[0];
  assert.ok(!isPayment({ ...payment, amountPaise: 1.1 }));
  assert.ok(!isPayment({ ...payment, amountPaise: -1 }));
  assert.ok(!isPayment({ ...payment, currency: "fake" }));
  assert.ok(!isPayment({ ...payment, canCapture: true }));
  const failed = { ...payment, status: "failed", paidAt: null, refundedAt: null, canCapture: false, canRefund: false };
  assert.ok(isPayment(failed));
  assert.ok(!isPaymentSnapshot({ ...snapshot, records: [payment, payment] }));
  let payload: unknown = { ...snapshot, source: "live", records: [{ ...payment, amountPaise: "123" }] };
  let status = 200;
  context.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(payload), { status }));
  const service = createApiPaymentService("test-csrf-token");
  await assert.rejects(service.load(), /invalid payment data/);
  payload = { ...payment, id: "another-id" };
  await assert.rejects(service.capture(payment.id), /invalid payment/);
  status = 403;
  await assert.rejects(service.capture(payment.id), /403/);
});
