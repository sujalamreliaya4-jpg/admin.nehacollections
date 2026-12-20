import demo from "./customer-profile-demo.json" with { type: "json" };
import type { CustomerData, CustomerRow } from "./customers.ts";

export const customerTabs = ["overview", "activity", "deals", "documents"] as const;
export type CustomerTab = typeof customerTabs[number];
export const noteCategories = ["Product Feedback", "Requirements", "Financial"] as const;
export type CustomerNote = {
  id: string; title: string; category: typeof noteCategories[number]; content: string;
  author: string; tags: string[]; createdAt: string;
};
export type CustomerProfileState = {
  notes: CustomerNote[]; deletedDocumentIds: string[];
  dealStages: Record<string, number>; renewalDate: string | null;
};

export function parseCustomerLocation(hash: string): { id: string; tab: CustomerTab } | null {
  const match = /^#customers\/(CUS-(?:\d{4}|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})|[1-9]\d{0,5})\/(overview|activity|deals|documents)$/.exec(hash);
  if (!match) return null;
  const id = /^\d+$/.test(match[1]) ? `CUS-${1000 + Number(match[1])}` : match[1];
  return { id, tab: match[2] as CustomerTab };
}

export function getCustomerBusiness(customerId: string) {
  const index = /^CUS-\d{4}$/.test(customerId) ? Number(customerId.slice(4)) - 1001 : -1;
  return demo.profiles[index] ?? null;
}

export function createCustomerProfileState(customerId: string, now: Date): CustomerProfileState {
  return {
    notes: getCustomerBusiness(customerId) ? demo.notes.map((note, index) => ({
      ...note, category: note.category as CustomerNote["category"], tags: [...note.tags],
      createdAt: new Date(+now - index * 7 * 86400000).toISOString(),
    })) : [],
    deletedDocumentIds: [], dealStages: {}, renewalDate: null,
  };
}

const text = (value: unknown, max: number) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const validDate = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
export function isCustomerProfileState(value: unknown): value is CustomerProfileState {
  if (!value || typeof value !== "object") return false;
  const state = value as CustomerProfileState;
  return Array.isArray(state.notes) && state.notes.length <= 500 && state.notes.every((note) =>
    note && text(note.id, 100) && text(note.title, 100) && noteCategories.includes(note.category) &&
    text(note.content, 20000) && text(note.author, 100) && validDate(note.createdAt) &&
    Array.isArray(note.tags) && note.tags.length <= 20 && note.tags.every((tag) => text(tag, 50))) &&
    new Set(state.notes.map((note) => note.id)).size === state.notes.length &&
    Array.isArray(state.deletedDocumentIds) && state.deletedDocumentIds.every((id) => Object.values(demo.documents).flat().some((doc) => doc.id === id)) &&
    !!state.dealStages && typeof state.dealStages === "object" && !Array.isArray(state.dealStages) &&
    Object.entries(state.dealStages).every(([id, stage]) => demo.deals.some((deal) => deal.id === id && Number.isInteger(stage) && stage >= deal.stage && stage <= deal.totalStages)) &&
    (state.renewalDate === null || validDate(state.renewalDate));
}

export function saveCustomerNote(state: CustomerProfileState, input: Pick<CustomerNote, "title" | "category" | "content" | "tags">, author: string, now: Date, id?: string): CustomerProfileState {
  const existing = id ? state.notes.find((note) => note.id === id) : undefined;
  if (id && !existing) throw new Error("This note no longer exists. Reopen the note and try again.");
  const note: CustomerNote = {
    ...input, id: existing?.id ?? crypto.randomUUID(), author: existing?.author ?? author,
    createdAt: existing?.createdAt ?? now.toISOString(), title: input.title.trim(), content: input.content.trim(),
    tags: [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))],
  };
  const updated = { ...state, notes: existing ? state.notes.map((item) => item.id === id ? note : item) : [note, ...state.notes] };
  if (!isCustomerProfileState(updated)) throw new Error("Enter a title, category and content. Use at most 20 tags (50 characters each).");
  return updated;
}

export function advanceCustomerDeal(state: CustomerProfileState, id: string): CustomerProfileState {
  const deal = demo.deals.find((item) => item.id === id);
  if (!deal) throw new Error("Deal not found.");
  return { ...state, dealStages: { ...state.dealStages, [id]: Math.min(deal.totalStages, (state.dealStages[id] ?? deal.stage) + 1) } };
}

export function getCustomerActivity(customer: CustomerRow, data: CustomerData, notes: CustomerNote[]) {
  return [
    { id: `created-${customer.id}`, at: customer.createdAt, title: "Customer account created", detail: customer.email, type: "account" },
    ...data.logins.filter((login) => login.customerId === customer.id).map((login) => ({ id: login.id, at: login.at, title: "Signed in to the website", detail: "Successful sign-in", type: "login" })),
    ...customer.orders.map((order) => ({ id: order.id, at: order.date, title: `Order ${order.id}`, detail: `${order.product} · ${order.status}`, type: "order" })),
    ...notes.map((note) => ({ id: note.id, at: note.createdAt, title: `${note.author} added a note`, detail: note.title, type: "note" })),
  ].filter((event) => Number.isFinite(Date.parse(event.at)) && (event.type === "note" || Date.parse(event.at) <= Date.parse(data.asOf))).sort((a, b) => b.at.localeCompare(a.at));
}

export { demo as customerProfileDemo };
