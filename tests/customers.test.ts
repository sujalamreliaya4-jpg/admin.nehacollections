import test from "node:test";
import assert from "node:assert/strict";
import { createDemoCustomer, createDemoCustomerData, filterCustomers, getCustomerOverview, getCustomerRows, isCreatedCustomer, isCustomerOnline } from "../lib/customers.ts";
import type { CustomerData } from "../lib/customers.ts";

const now = new Date("2026-11-24T12:00:00Z");

test("demo accounts, purchases and login events remain internally consistent", () => {
  const data = createDemoCustomerData(now);
  const overview = getCustomerOverview(data, "month");
  assert.equal(data.source, "demo");
  assert.equal(data.customers.length, 16);
  assert.equal(new Set(data.customers.map((customer) => customer.id)).size, 16);
  assert.equal(new Set(data.logins.map((login) => login.id)).size, data.logins.length);
  assert.equal(overview.online, 3);
  assert.equal(data.customers.filter((customer) => !customer.lastLoginAt).length, 2);
  for (const login of data.logins) {
    const customer = data.customers.find((customer) => customer.id === login.customerId)!;
    assert.ok(customer);
    assert.ok(Date.parse(login.at) >= Date.parse(customer.createdAt));
    assert.ok(Date.parse(login.at) <= +now);
  }
  assert.ok(overview.loginCount > overview.signedIn);
  assert.ok(overview.paidBuyers <= overview.buyers);
  assert.ok(overview.repeatBuyers <= overview.paidBuyers);
  assert.equal(overview.countries.reduce((sum, country) => sum + country.customers, 0), 16);
  assert.equal(overview.timeline.reduce((sum, row) => sum + row.revenue, 0), overview.revenue);
});

test("overview distinguishes unique users, repeated logins and UTC day boundaries", () => {
  const demo = createDemoCustomerData(now);
  const data: CustomerData = {
    ...demo,
    customers: [
      { ...demo.customers[0], createdAt: "2026-11-01T00:00:00Z", lastSeenAt: "2026-11-24T11:58:00Z" },
      { ...demo.customers[1], createdAt: "2026-11-24T00:00:00Z", lastSeenAt: "2026-11-24T13:00:00Z" },
    ],
    orders: [],
    logins: [
      { id: "yesterday", customerId: demo.customers[0].id, at: "2026-11-23T23:59:59Z" },
      { id: "today", customerId: demo.customers[1].id, at: "2026-11-24T00:00:00Z" },
      { id: "again", customerId: demo.customers[1].id, at: "2026-11-24T10:00:00Z" },
      { id: "future", customerId: demo.customers[0].id, at: "2026-11-25T00:00:00Z" },
      { id: "invalid", customerId: demo.customers[0].id, at: "invalid" },
      { id: "unknown", customerId: "missing", at: "2026-11-24T10:00:00Z" },
    ],
  };
  const summary = getCustomerOverview(data, "week");
  assert.equal(summary.signedInToday, 1);
  assert.equal(summary.signedIn, 2);
  assert.equal(summary.loginCount, 3);
  assert.equal(summary.online, 1);
  assert.equal(summary.newCustomers, 1);
  assert.equal(summary.returning, 1);
  assert.equal(summary.timeline[0].date.slice(0, 10), "2026-11-23");
});

test("customer totals aggregate purchases by stable ID and only sum valid paid amounts", () => {
  const data = createDemoCustomerData(now);
  const customer = data.customers[0];
  const order = { ...data.orders[0], customerId: customer.id, date: "2026-11-01", status: "Paid" as const };
  data.orders = [
    { ...order, id: "one", amount: .1 },
    { ...order, id: "two", amount: .2 },
    { ...order, id: "pending", amount: 999, status: "Pending" },
    { ...order, id: "refunded", amount: 999, status: "Refunded" },
    { ...order, id: "bad", amount: NaN },
    { ...order, id: "negative", amount: -1 },
    { ...order, id: "future", date: "2027-01-01" },
    { ...order, id: "invalid", date: "invalid" },
    { ...order, id: "missing", customerId: "missing" },
  ];
  const [row] = getCustomerRows(data);
  assert.equal(row.orders.length, 4);
  assert.equal(row.totalSpent, .3);
  assert.equal(getCustomerOverview(data, "month").revenue, .3);
});

test("customer activity filters combine with country search and sorting without changing the source", () => {
  const rows = getCustomerRows(createDemoCustomerData(now));
  const original = rows.map((customer) => customer.id);
  assert.equal(filterCustomers(rows, "", "Online", "newest", +now).length, 3);
  assert.equal(filterCustomers(rows, "", "Never signed in", "newest", +now).length, 2);
  assert.ok(filterCustomers(rows, " india ", "Online", "name", +now).every((customer) => customer.country === "India" && isCustomerOnline(customer, +now)));
  const spending = filterCustomers(rows, "", "Paying customers", "spent", +now);
  assert.ok(spending.length > 0);
  assert.ok(spending.every((customer, index) => customer.totalSpent > 0 && (!index || customer.totalSpent <= spending[index - 1].totalSpent)));
  assert.equal(filterCustomers(rows, "missing name", "All", "newest", +now).length, 0);
  assert.deepEqual(rows.map((customer) => customer.id), original);
});

test("empty periods stay finite, preserve calendar boundaries and invent no activity", () => {
  const empty: CustomerData = { source: "demo", asOf: "2026-01-01T00:00:00Z", customers: [], orders: [], logins: [] };
  for (const period of ["week", "month", "quarter", "year"] as const) {
    const summary = getCustomerOverview(empty, period);
    assert.equal(summary.total, 0);
    assert.equal(summary.revenue, 0);
    assert.equal(summary.loginCount, 0);
    assert.ok(summary.timeline.length > 0);
    assert.ok(summary.timeline.every((row) => Number.isFinite(row.revenue) && row.logins === 0));
  }
  assert.equal(getCustomerOverview(empty, "week").timeline[0].date.slice(0, 10), "2025-12-29");
  assert.equal(getCustomerOverview(empty, "year").timeline[0].date.slice(0, 10), "2026-01-01");
});

test("dashboard drill-down filters return the same customers as their displayed counts", () => {
  const data = createDemoCustomerData(now);
  const rows = getCustomerRows(data);
  for (const period of ["week", "month", "quarter", "year"] as const) {
    const summary = getCustomerOverview(data, period);
    for (const [filter, expected] of [
      ["New this period", summary.newCustomers],
      ["Signed in this period", summary.signedIn],
      ["Paid this period", summary.paidBuyers],
      ["Repeat buyers", summary.repeatBuyers],
      ["Signed in today", summary.signedInToday],
    ] as const) {
      assert.equal(filterCustomers(rows, "", filter, "newest", +now, period, data.logins).length, expected, `${period}: ${filter}`);
    }
  }
});

test("adding a demo customer updates totals without inventing a sign-in or purchase", () => {
  const data = createDemoCustomerData(now);
  const before = getCustomerOverview(data, "month");
  const customer = createDemoCustomer({ name: "  Test Customer  ", email: "  TEST@Example.com ", country: " India " }, data.customers, now);
  assert.equal(customer.name, "Test Customer");
  assert.equal(customer.email, "test@example.com");
  assert.ok(isCreatedCustomer(JSON.parse(JSON.stringify(customer))));
  data.customers.unshift(customer);
  const after = getCustomerOverview(data, "month");
  assert.equal(after.total, before.total + 1);
  assert.equal(after.newCustomers, before.newCustomers + 1);
  assert.equal(after.signedInToday, before.signedInToday);
  assert.equal(after.revenue, before.revenue);
  assert.equal(getCustomerRows(data)[0].orders.length, 0);
  assert.throws(() => createDemoCustomer({ name: "Another Customer", email: "TEST@example.com", country: "India" }, data.customers, now), /already exists/);
});

test("customer form input and restored browser records must be valid", () => {
  const input = { name: "Test Customer", email: "test@example.com", country: "India" };
  for (const invalid of [{ ...input, name: " " }, { ...input, email: "invalid" }, { ...input, country: " " }]) {
    assert.throws(() => createDemoCustomer(invalid, [], now));
  }
  const customer = createDemoCustomer(input, [], now);
  for (const invalid of [null, {}, { ...customer, id: "invalid" }, { ...customer, email: "bad" }, { ...customer, createdAt: "invalid" }, { ...customer, lastLoginAt: now.toISOString() }]) {
    assert.equal(isCreatedCustomer(invalid), false);
  }
});

test("referral totals only include new accounts with a known referring customer", () => {
  const data = createDemoCustomerData(now);
  data.customers = data.customers.slice(0, 3).map((customer, index) => ({ ...customer, createdAt: index === 2 ? "2026-10-01T00:00:00Z" : "2026-11-01T00:00:00Z", referrerId: index ? data.customers[0].id : "missing" }));
  assert.equal(getCustomerOverview(data, "month").referrals, 1);
  assert.equal(getCustomerOverview(data, "year").referrals, 2);
});
