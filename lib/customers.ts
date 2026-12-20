import { orders } from "./data.ts";
import type { Order, Period } from "./data.ts";

export type Customer = {
  id: string;
  name: string;
  email: string;
  country: string;
  createdAt: string;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  referrerId: string | null;
};
export type CustomerData = {
  source: "demo" | "live";
  asOf: string;
  customers: Customer[];
  orders: (Order & { customerId: string })[];
  logins: { id: string; customerId: string; at: string }[];
};
export type CustomerRow = Customer & {
  orders: Order[];
  totalSpent: number;
};

const day = 86_400_000;

function periodStart(period: Period, now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (period === "week") start.setUTCDate(now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  if (period === "quarter") start.setUTCMonth(Math.floor(now.getUTCMonth() / 3) * 3);
  if (period === "year") start.setUTCMonth(0);
  return start;
}

export function isCustomerOnline(customer: Customer, now: number) {
  const seen = Date.parse(customer.lastSeenAt ?? "");
  return seen <= now && seen >= now - 5 * 60_000;
}

export function getCustomerRows(data: CustomerData): CustomerRow[] {
  const now = Date.parse(data.asOf);
  return data.customers.map((customer) => {
    const customerOrders = data.orders
      .filter((order) => order.customerId === customer.id &&
        Date.parse(order.date) <= now && Number.isFinite(order.amount) && order.amount >= 0)
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    return {
      ...customer,
      orders: customerOrders,
      totalSpent: customerOrders.reduce((sum, order) =>
        sum + (order.status === "Paid" ? (Math.round(order.amount * 100) - Math.round((order.refundedAmount ?? 0) * 100)) : 0), 0) / 100,
    };
  });
}

export function filterCustomers(
  rows: CustomerRow[], query: string, status: string, sort: string, now: number,
  period: Period = "month", logins: CustomerData["logins"] = [],
) {
  const today = new Date(now).toISOString().slice(0, 10);
  const start = +periodStart(period, new Date(now));
  const inPeriod = (date: string) => Date.parse(date) >= start && Date.parse(date) <= now;
  return rows.filter((customer) => {
    const matchesStatus = status === "All" ||
      (status === "Online" && isCustomerOnline(customer, now)) ||
      (status === "Signed in today" && customer.lastLoginAt?.slice(0, 10) === today && Date.parse(customer.lastLoginAt) <= now) ||
      (status === "Never signed in" && customer.lastLoginAt === null) ||
      (status === "Paying customers" && customer.totalSpent > 0) ||
      (status === "New this period" && inPeriod(customer.createdAt)) ||
      (status === "Signed in this period" && logins.some((login) => login.customerId === customer.id && inPeriod(login.at))) ||
      (status === "Paid this period" && customer.orders.some((order) => order.status === "Paid" && inPeriod(order.date))) ||
      (status === "Repeat buyers" && customer.orders.filter((order) => order.status === "Paid" && inPeriod(order.date)).length > 1);
    return matchesStatus && `${customer.name} ${customer.email} ${customer.country}`
      .toLowerCase().includes(query.trim().toLowerCase());
  }).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) :
    sort === "spent" ? b.totalSpent - a.totalSpent :
    sort === "login" ? Date.parse(b.lastLoginAt ?? "1970-01-01") - Date.parse(a.lastLoginAt ?? "1970-01-01") :
    Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function getCustomerOverview(data: CustomerData, period: Period) {
  const now = new Date(data.asOf);
  const start = periodStart(period, now);
  const inPeriod = (date: string) => Date.parse(date) >= +start && Date.parse(date) <= +now;
  const ids = new Set(data.customers.map((customer) => customer.id));
  const logins = data.logins.filter((login) => ids.has(login.customerId) && inPeriod(login.at));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const validOrders = data.orders.filter((order) => ids.has(order.customerId) && inPeriod(order.date) &&
    Number.isFinite(order.amount) && order.amount >= 0);
  const paidOrders = validOrders.filter((order) => order.status === "Paid");
  const signedIn = new Set(logins.map((login) => login.customerId));
  const buyers = new Set(validOrders.map((order) => order.customerId));
  const paidBuyers = new Set(paidOrders.map((order) => order.customerId));
  const monthly = period === "quarter" || period === "year";
  const key = (date: string) => date.slice(0, monthly ? 7 : 10);
  const timeline: { date: string; label: string; logins: number; users: number; revenue: number; orderValue: number }[] = [];
  const cursor = new Date(start);
  while (+cursor <= +now) {
    const date = cursor.toISOString();
    const bucketLogins = logins.filter((login) => key(login.at) === key(date));
    const bucketOrders = validOrders.filter((order) => key(order.date) === key(date));
    timeline.push({
      date,
      label: new Intl.DateTimeFormat("en-GB", { ...(monthly ? { month: "short" } : { day: "2-digit", month: "short" }), timeZone: "UTC" }).format(cursor),
      logins: bucketLogins.length,
      users: new Set(bucketLogins.map((login) => login.customerId)).size,
      revenue: bucketOrders.reduce((sum, order) => sum + (order.status === "Paid" ? (Math.round(order.amount * 100) - Math.round((order.refundedAmount ?? 0) * 100)) : 0), 0) / 100,
      orderValue: bucketOrders.reduce((sum, order) => sum + Math.round(order.amount * 100), 0) / 100,
    });
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return {
    total: data.customers.length,
    newCustomers: data.customers.filter((customer) => inPeriod(customer.createdAt)).length,
    referrals: data.customers.filter((customer) => customer.referrerId && ids.has(customer.referrerId) && inPeriod(customer.createdAt)).length,
    online: data.customers.filter((customer) => isCustomerOnline(customer, +now)).length,
    signedInToday: new Set(data.logins.filter((login) => ids.has(login.customerId) && Date.parse(login.at) >= today && Date.parse(login.at) <= +now).map((login) => login.customerId)).size,
    signedIn: signedIn.size,
    loginCount: logins.length,
    returning: data.customers.filter((customer) => signedIn.has(customer.id) && Date.parse(customer.createdAt) < +start).length,
    buyers: buyers.size,
    paidBuyers: paidBuyers.size,
    repeatBuyers: [...paidBuyers].filter((id) => paidOrders.filter((order) => order.customerId === id).length > 1).length,
    revenue: paidOrders.reduce((sum, order) => sum + (Math.round(order.amount * 100) - Math.round((order.refundedAmount ?? 0) * 100)), 0) / 100,
    pending: validOrders.filter((order) => order.status === "Pending"),
    refunded: validOrders.filter((order) => order.status === "Refunded"),
    timeline,
    countries: [...new Set(data.customers.map((customer) => customer.country))].map((country) => {
      const customers = data.customers.filter((customer) => customer.country === country);
      const countryIds = new Set(customers.map((customer) => customer.id));
      return { country, customers: customers.length, revenue: paidOrders.filter((order) => countryIds.has(order.customerId)).reduce((sum, order) => sum + (Math.round(order.amount * 100) - Math.round((order.refundedAmount ?? 0) * 100)), 0) / 100 };
    }).sort((a, b) => b.customers - a.customers),
  };
}

export function createDemoCustomerData(now = new Date()): CustomerData {
  const extra = ["Arjun Rao", "Diya Nair", "Rohan Verma", "Sara Wilson", "Omar Ali", "Emma Chen", "Neel Trivedi", "Zara Khan"];
  const countries = ["India", "India", "India", "United States", "India", "United Kingdom", "India", "India", "India", "India", "Canada", "United States", "United Arab Emirates", "Singapore", "India", "India"];
  const customers: Customer[] = [...orders.map((order) => ({ name: order.customer, email: order.email })),
    ...extra.map((name) => ({ name, email: `${name.toLowerCase().replaceAll(" ", ".")}@example.com` }))].map((person, index) => ({
      ...person, id: `CUS-${1001 + index}`, country: countries[index],
      createdAt: new Date(+now - (index + 1) * 3 * day).toISOString(), lastLoginAt: null, lastSeenAt: null,
      referrerId: index > 0 && index % 4 === 0 ? `CUS-${1000 + index}` : null,
    }));
  const logins: CustomerData["logins"] = [];
  customers.slice(0, -2).forEach((customer, index) => {
    for (let offset = 29; offset >= 0; offset--) {
      if ((offset + index) % 3 !== 0) continue;
      const at = new Date(+now - offset * day - (index + 1) * 25 * 60_000).toISOString();
      if (at < customer.createdAt) continue;
      logins.push({ id: `LOGIN-${index}-${offset}`, customerId: customer.id, at });
      if (offset % 2 === 0) logins.push({ id: `LOGIN-${index}-${offset}-repeat`, customerId: customer.id, at: new Date(Date.parse(at) + 5000).toISOString() });
    }
    if (index < 3) {
      const at = new Date(+now - (index + 1) * 60_000).toISOString();
      logins.push({ id: `LOGIN-${index}-online`, customerId: customer.id, at });
      customer.lastSeenAt = at;
    }
    customer.lastLoginAt = logins.filter((login) => login.customerId === customer.id).map((login) => login.at).sort().at(-1) ?? null;
  });
  const demoOrders = Array.from({ length: 24 }, (_, index) => {
    const original = orders[index % orders.length];
    const customer = customers[index % (customers.length - 2)];
    return { ...original, id: `DEMO-${2001 + index}`, customerId: customer.id, customer: customer.name, email: customer.email,
      date: new Date(Math.max(Date.parse(customer.createdAt), +now - (index + 1) * day)).toISOString() };
  });
  return { source: "demo", asOf: now.toISOString(), customers, orders: demoOrders, logins };
}

export function createDemoCustomer(input: { name: string; email: string; country: string }, customers: Customer[], now = new Date()): Customer {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const country = input.country.trim();
  if (name.length < 2 || name.length > 100) throw new Error("Enter a customer name between 2 and 100 characters.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (country.length < 2 || country.length > 80) throw new Error("Enter the customer's country.");
  if (customers.some((customer) => customer.email.toLowerCase() === email)) throw new Error("A customer with this email already exists.");
  return { id: `CUS-${crypto.randomUUID()}`, name, email, country, createdAt: now.toISOString(), lastLoginAt: null, lastSeenAt: null, referrerId: null };
}

export function isCreatedCustomer(value: unknown): value is Customer {
  if (!value || typeof value !== "object") return false;
  const customer = value as Record<string, unknown>;
  return typeof customer.id === "string" && /^CUS-[0-9a-f-]{36}$/.test(customer.id) &&
    typeof customer.name === "string" && customer.name.trim().length >= 2 && customer.name.length <= 100 &&
    typeof customer.email === "string" && customer.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) &&
    typeof customer.country === "string" && customer.country.trim().length >= 2 && customer.country.length <= 80 &&
    typeof customer.createdAt === "string" && Number.isFinite(Date.parse(customer.createdAt)) &&
    customer.lastLoginAt === null && customer.lastSeenAt === null && customer.referrerId === null;
}
