import test from "node:test";
import assert from "node:assert/strict";
import { advanceCustomerDeal, createCustomerProfileState, customerProfileDemo, getCustomerActivity, getCustomerBusiness, isCustomerProfileState, parseCustomerLocation, saveCustomerNote } from "../lib/customer-profile.ts";
import { createDemoCustomer, createDemoCustomerData, getCustomerRows } from "../lib/customers.ts";

const now = new Date("2026-11-24T12:00:00Z");

test("customer deep links preserve IDs and tabs and reject malformed locations", () => {
  assert.deepEqual(parseCustomerLocation("#customers/1/overview"), { id: "CUS-1001", tab: "overview" });
  const id = "CUS-e97916b4-dd07-42e2-aaaf-38c6a57c0b9e";
  for (const tab of ["overview", "activity", "deals", "documents"]) {
    assert.deepEqual(parseCustomerLocation(`#customers/${id}/${tab}`), { id, tab });
  }
  for (const hash of ["#customers", "#customers/0/overview", "#customers/1/missing", "#customers/../../overview", "#customers/CUS-/overview", "#customers/1/overview/extra"]) assert.equal(parseCustomerLocation(hash), null);
});

test("profile fixtures are isolated per customer and new customers start empty", () => {
  const first = createCustomerProfileState("CUS-1001", now);
  const second = createCustomerProfileState("CUS-1002", now);
  assert.ok(isCustomerProfileState(first));
  assert.equal(getCustomerBusiness("CUS-1001")?.company, "Google LLC");
  assert.equal(first.notes.length, 3);
  first.notes[0].tags.push("Local only");
  assert.ok(!second.notes[0].tags.includes("Local only"));
  assert.ok(!customerProfileDemo.notes[0].tags.includes("Local only"));
  const newCustomer = createDemoCustomer({ name: "New Person", email: "new@example.com", country: "India" }, [], now);
  assert.equal(getCustomerBusiness(newCustomer.id), null);
  assert.deepEqual(createCustomerProfileState(newCustomer.id, now).notes, []);
});

test("adding and editing notes validates input without changing existing state or authors", () => {
  const original = createCustomerProfileState("CUS-1001", now);
  const input = { title: " Follow-up ", category: "Requirements" as const, content: " Call next week ", tags: [" API ", "API", ""] };
  const added = saveCustomerNote(original, input, "Admin", now);
  assert.equal(original.notes.length, 3);
  assert.equal(added.notes.length, 4);
  assert.deepEqual(added.notes[0].tags, ["API"]);
  assert.equal(added.notes[0].title, "Follow-up");
  assert.equal(added.notes[0].content, "Call next week");
  const edited = saveCustomerNote(added, { ...input, content: "Updated requirements" }, "Another admin", now, added.notes[0].id);
  assert.equal(edited.notes[0].author, "Admin");
  assert.equal(edited.notes[0].id, added.notes[0].id);
  assert.equal(edited.notes.length, 4);
  assert.equal(added.notes[0].content, "Call next week");
  assert.throws(() => saveCustomerNote(original, { ...input, content: " " }, "Admin", now));
  assert.throws(() => saveCustomerNote(original, { ...input, title: "x".repeat(101) }, "Admin", now));
  assert.throws(() => saveCustomerNote(original, input, "Admin", now, "missing"));
});

test("restored notes, document removals and deal stages must satisfy the profile schema", () => {
  const state = createCustomerProfileState("CUS-1001", now);
  assert.ok(isCustomerProfileState(JSON.parse(JSON.stringify(state))));
  assert.ok(!isCustomerProfileState({ ...state, notes: [{ ...state.notes[0], content: null }] }));
  assert.ok(!isCustomerProfileState({ ...state, notes: [state.notes[0], state.notes[0]] }));
  assert.ok(!isCustomerProfileState({ ...state, deletedDocumentIds: ["missing"] }));
  assert.ok(!isCustomerProfileState({ ...state, dealStages: { "deal-001": 7 } }));
  assert.ok(!isCustomerProfileState({ ...state, renewalDate: "invalid" }));
  const changed = { ...state, deletedDocumentIds: ["doc-001"], renewalDate: "2027-11-24T12:00:00Z" };
  const advanced = advanceCustomerDeal(changed, "deal-001");
  assert.equal(advanced.dealStages["deal-001"], 5);
  assert.equal(advanceCustomerDeal(advanceCustomerDeal(advanced, "deal-001"), "deal-001").dealStages["deal-001"], 6);
  assert.ok(isCustomerProfileState(advanced));
  assert.deepEqual(state.dealStages, {});
  assert.throws(() => advanceCustomerDeal(state, "missing"));
});

test("activity includes only the selected customer's linked purchases and logins, plus newly saved notes", () => {
  const data = createDemoCustomerData(now);
  const [customer] = getCustomerRows(data);
  const later = new Date(+now + 60000);
  const state = saveCustomerNote(createCustomerProfileState(customer.id, now), { title: "New note", category: "Financial", content: "Budget approved", tags: [] }, "Admin", later);
  const events = getCustomerActivity(customer, data, state.notes);
  assert.equal(events[0].detail, "New note");
  assert.equal(events.filter((event) => event.type === "login").length, data.logins.filter((login) => login.customerId === customer.id).length);
  assert.deepEqual(events.filter((event) => event.type === "order").map((event) => event.id).sort(), customer.orders.map((order) => order.id).sort());
  assert.ok(events.every((event, index) => !index || events[index - 1].at >= event.at));
});
