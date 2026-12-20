import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { KycError, maxKycFileBytes, publicKycDetails, validateKycDetails, validateKycImage } from "../lib/seller-kyc.ts";
import { SellerKycStore } from "../lib/seller-kyc-store.ts";
import type { KycActor } from "../lib/seller-kyc-store.ts";
import { createKycHandlers } from "../lib/seller-kyc-http.ts";
import { SellerFolders } from "../lib/seller-folders.ts";

const directory = mkdtempSync(join(tmpdir(), "metusk-kyc-test-"));
const database = new DatabaseSync(join(directory, "kyc.sqlite"));
database.exec("PRAGMA foreign_keys = ON; CREATE TABLE metusk_admin_user(id TEXT PRIMARY KEY, name TEXT NOT NULL)");
const key = randomBytes(32).toString("hex");
const storage = join(directory, "sellers");
const store = new SellerKycStore(database, key, storage);
const image = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jE1sAAAAASUVORK5CYII=", "base64"));
const files = { panProof: { bytes: image, mime: "image/png" }, bankProof: { bytes: image, mime: "image/png" } };
const input = {
  version: "0", storeName: "Test Design Studio", legalName: "Test Seller", businessType: "individual", phone: "+919876543210",
  address: "123 Example Road", city: "Surat", state: "Gujarat", postalCode: "395001", pan: "ABCDE1234F",
  bankName: "Test Bank", accountHolder: "Test Seller", accountNumber: "001234567890", confirmAccountNumber: "001234567890", ifsc: "SBIN0001234", consent: "accepted",
};
function actor(role = "pending"): KycActor {
  const id = randomUUID();
  database.prepare("INSERT INTO metusk_admin_user(id, name) VALUES (?,?)").run(id, "Test " + role);
  return { id, name: "Test " + role, email: `${id}@example.com`, role };
}
const admin = actor("admin");
const origin = "http://127.0.0.1:3000";
function handlers(current: KycActor | null) { return createKycHandlers(() => store, async () => current, origin); }
function request(body?: unknown, from = origin) {
  return new Request(origin + "/api/admin/seller-kyc", { method: body === undefined ? "GET" : "PATCH", headers: { Origin: from, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}
function submissionRequest(fields = input, from = origin) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  for (const kind of ["panProof", "bankProof"]) form.set(kind, new File([image], "proof.png", { type: "image/png" }));
  return new Request(origin + "/api/seller/kyc", { method: "PUT", headers: { Origin: from }, body: form });
}
before(async () => { await store.migrate(); });
after(() => { database.close(); rmSync(directory, { recursive: true, force: true }); });

test("KYC validates required fields, consent and matching bank accounts without losing leading zeroes", () => {
  const details = validateKycDetails({ ...input, pan: "abcde1234f", ifsc: "sbin0001234", email: "forged@example.com" }, "signed-in@example.com");
  assert.equal(details.pan, "ABCDE1234F");
  assert.equal(details.accountNumber, "001234567890");
  assert.equal(details.email, "signed-in@example.com");
  for (const patch of [{ consent: "" }, { pan: "invalid" }, { ifsc: "SBIN1001234" }, { accountNumber: 123456789 }, { confirmAccountNumber: "999999999" }, { postalCode: "000000" }, { businessType: "admin" }, { phone: "not a number" }]) {
    assert.throws(() => validateKycDetails({ ...input, ...patch }, "signed-in@example.com"), KycError);
  }
  const publicDetails = publicKycDetails(details);
  assert.ok(!JSON.stringify(publicDetails).includes(input.pan));
  assert.ok(!JSON.stringify(publicDetails).includes(input.accountNumber));
  assert.equal(publicDetails.maskedAccountNumber, "•••• 7890");
});

test("proof validation rejects spoofed MIME types, non-images and excessive sizes", () => {
  assert.equal(validateKycImage(image, "image/png"), "image/png");
  assert.throws(() => validateKycImage(image, "image/jpeg"), KycError);
  assert.throws(() => validateKycImage(new TextEncoder().encode("<script>alert(1)</script>"), "image/png"), KycError);
  assert.throws(() => validateKycImage(new Uint8Array(maxKycFileBytes + 1), "image/png"), KycError);
  assert.throws(() => new SellerKycStore(database, "", storage), /not configured/);
});

test("submissions persist encrypted details and proofs, return masked fields, and survive a new store instance", async () => {
  const seller = actor();
  const record = await store.submit(seller, { ...input, owner_id: admin.id, status: "approved", providerStatus: "verified" }, files);
  assert.equal(record.status, "submitted");
  assert.equal(record.providerStatus, "not_connected");
  assert.equal(record.details.email, seller.email);
  assert.equal(record.documents.length, 2);
  assert.equal(record.history[0].action, "submitted");
  const serialized = JSON.stringify(record);
  assert.ok(!serialized.includes(input.pan));
  assert.ok(!serialized.includes(input.accountNumber));
  assert.ok(!serialized.includes(Buffer.from(image).toString("base64")));
  const raw = database.prepare("SELECT payload FROM seller_kyc WHERE id = ?").get(record.id)!;
  assert.ok(!String(raw.payload).includes(input.legalName));
  assert.ok(!String(raw.payload).includes(input.accountNumber));
  const rawDocument = database.prepare("SELECT payload FROM seller_kyc_document WHERE id = ?").get(record.documents[0].id)!;
  assert.ok(!String(rawDocument.payload).includes(Buffer.from(image).toString("base64")));
  const restarted = new SellerKycStore(database, key, storage);
  assert.equal((await restarted.own(seller))?.id, record.id);
  assert.equal(await store.own(actor()), null);
  const document = await store.document(seller, null, record.documents[0].id);
  assert.deepEqual(new Uint8Array(document.bytes), image);
  assert.ok((await store.own(seller))!.history.some((event) => event.action === "document_accessed"));
});

test("admin review requires a reason for rejection/corrections, never verifies the bank, and stale decisions cannot overwrite updates", async () => {
  const seller = actor();
  const submitted = await store.submit(seller, input, files);
  await assert.rejects(store.review(seller, submitted.id, { version: 1, action: "approve", note: "" }), (error: unknown) => error instanceof KycError && error.status === 403);
  await assert.rejects(store.review(admin, submitted.id, { version: 1, action: "request_changes", note: "bad" }), KycError);
  const corrections = await store.review(admin, submitted.id, { version: 1, action: "request_changes", note: "Please upload a clearer bank proof." });
  assert.equal(corrections.status, "changes_requested");
  assert.equal(corrections.reviewNote, "Please upload a clearer bank proof.");
  await assert.rejects(store.submit(seller, input, files), (error: unknown) => error instanceof KycError && error.status === 409);
  const resubmitted = await store.submit(seller, { ...input, version: String(corrections.version), pan: "", accountNumber: "", confirmAccountNumber: "" }, {});
  const approved = await store.review(admin, submitted.id, { version: resubmitted.version, action: "approve", note: "Checked submitted proofs." });
  assert.equal(approved.status, "approved");
  assert.equal(approved.providerStatus, "not_connected");
  assert.equal(approved.history.filter((event) => event.action === "approve").length, 1);
  const changedBank = { ...input, version: String(approved.version), accountNumber: "001234567891", confirmAccountNumber: "001234567891" };
  await assert.rejects(store.submit(seller, changedBank, {}), /Upload bank proof/);
  const updated = await store.submit(seller, changedBank, { bankProof: files.bankProof });
  assert.equal(updated.status, "submitted");
  assert.equal(updated.reviewNote, "");
  assert.equal(updated.details.maskedAccountNumber, "•••• 7891");
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM seller_kyc_document WHERE seller_id = ? AND active = 0").get(updated.id)!.count, 1);
  await assert.rejects(store.review(admin, updated.id, { version: approved.version, action: "approve", note: "" }), (error: unknown) => error instanceof KycError && error.status === 409);
});

test("concurrent submissions and reviews produce one successful version change", async () => {
  const seller = actor();
  const submissions = await Promise.allSettled([store.submit(seller, input, files), store.submit(seller, input, files)]);
  assert.equal(submissions.filter((result) => result.status === "fulfilled").length, 1);
  const record = (await store.own(seller))!;
  const reviews = await Promise.allSettled([
    store.review(admin, record.id, { version: record.version, action: "approve", note: "" }),
    store.review(admin, record.id, { version: record.version, action: "reject", note: "The bank proof does not match." }),
  ]);
  assert.equal(reviews.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal((await store.own(seller))!.version, 2);
});

test("authenticated seller APIs prevent cross-account reads, admin access and cross-origin writes", async () => {
  const seller = actor(), other = actor();
  assert.equal((await handlers(null).own(request())).status, 401);
  assert.equal((await handlers(seller).list(request())).status, 403);
  assert.equal((await handlers(seller).submit(submissionRequest(input, "https://attacker.example"))).status, 403);
  const submission = await handlers(seller).submit(submissionRequest());
  assert.equal(submission.status, 200);
  assert.match(submission.headers.get("cache-control")!, /no-store/);
  const record = await submission.json();
  assert.equal((await handlers(other).detail(request(), record.id)).status, 403);
  assert.equal(await (await handlers(other).own(request())).json(), null);
  assert.equal((await handlers(other).document(request(), null, record.documents[0].id)).status, 404);
  assert.equal((await handlers(seller).document(request(), record.id, record.documents[0].id)).status, 403);
  assert.equal((await handlers(admin).document(request(), randomUUID(), record.documents[0].id)).status, 404);
  const proof = await handlers(admin).document(request(), record.id, record.documents[0].id);
  assert.equal(proof.status, 200);
  assert.match(proof.headers.get("content-disposition")!, /^attachment;/);
  assert.equal(proof.headers.get("content-type"), "image/png");
  assert.equal(proof.headers.get("x-content-type-options"), "nosniff");
  assert.match(proof.headers.get("content-security-policy")!, /sandbox/);
  assert.equal((await handlers(admin).review(request({ version: 1, action: "approve", note: "" }, "https://attacker.example"), record.id)).status, 403);
  assert.equal((await handlers(admin).review(request({ version: 1, action: "approve", note: "" }), record.id)).status, 200);
});

test("requests are bounded, submissions are rate limited, and an administrator cannot self-approve", async () => {
  const oversized = new Request(origin + "/api/seller/kyc", { method: "PUT", headers: { Origin: origin, "Content-Length": "99999999" }, body: "bad" });
  assert.equal((await handlers(actor()).submit(oversized)).status, 413);
  const self = await store.submit(admin, input, files);
  await assert.rejects(store.review(admin, self.id, { version: self.version, action: "approve", note: "" }), (error: unknown) => error instanceof KycError && error.status === 403);
  const seller = actor();
  let version = 0;
  for (let attempt = 0; attempt < 5; attempt++) version = (await store.submit(seller, { ...input, version: String(version) }, attempt ? {} : files)).version;
  await assert.rejects(store.submit(seller, { ...input, version: String(version) }, {}), (error: unknown) => error instanceof KycError && error.status === 429);
});

test("encrypted data fails closed with the wrong key or after ciphertext tampering", async () => {
  const seller = actor();
  const record = await store.submit(seller, input, files);
  await assert.rejects(new SellerKycStore(database, randomBytes(32).toString("hex"), storage).own(seller));
  const row = database.prepare("SELECT payload FROM seller_kyc WHERE id = ?").get(record.id)!;
  const parts = String(row.payload).split(".");
  const ciphertext = Buffer.from(parts[3], "base64url"); ciphertext[0] ^= 1; parts[3] = ciphertext.toString("base64url");
  database.prepare("UPDATE seller_kyc SET payload = ? WHERE id = ?").run(parts.join("."), record.id);
  await assert.rejects(store.own(seller));
  database.prepare("UPDATE seller_kyc SET payload = ? WHERE id = ?").run(String(row.payload), record.id);
});

test("seller directory starts empty and lists only saved KYC, once per seller", async () => {
  const directoryDatabase = new DatabaseSync(":memory:");
  directoryDatabase.exec("PRAGMA foreign_keys = ON; CREATE TABLE metusk_admin_user(id TEXT PRIMARY KEY, name TEXT NOT NULL)");
  const seller: KycActor = { id: randomUUID(), name: "Registered seller", email: "seller@example.com", role: "pending" };
  const customer: KycActor = { id: randomUUID(), name: "Account without KYC", email: "customer@example.com", role: "pending" };
  for (const account of [seller, customer, admin]) directoryDatabase.prepare("INSERT INTO metusk_admin_user(id, name) VALUES (?,?)").run(account.id, account.name);
  const directoryStore = new SellerKycStore(directoryDatabase, key, join(directory, "directory-sellers"));
  const directoryHandlers = createKycHandlers(() => directoryStore, async () => admin, origin);
  try {
    await directoryStore.migrate();
    const empty = await (await directoryHandlers.list(request())).json();
    assert.equal(empty.total, 0);
    assert.deepEqual(empty.records, []);
    const submission = await directoryStore.submit(seller, input, files);
    await directoryStore.submit(seller, { ...input, version: String(submission.version) }, {});
    const response = await directoryHandlers.list(request());
    assert.equal(response.status, 200);
    const list = await response.json();
    assert.equal(list.total, 1);
    assert.deepEqual(list.records.map((record: { id: string; email: string }) => ({ id: record.id, email: record.email })), [{ id: submission.id, email: seller.email }]);
    assert.equal(list.counts.submitted, 1);
    assert.ok(!JSON.stringify(list).includes(customer.email));
    assert.ok(!JSON.stringify(list).includes(admin.email));
    assert.ok(!JSON.stringify(list).includes(input.pan));
    assert.ok(!JSON.stringify(list).includes(input.accountNumber));
  } finally { directoryDatabase.close(); }
});

test("admin queue counts, status filtering and pagination remain consistent", async () => {
  const all = await store.list(1, "all");
  assert.equal(all.total, Object.values(all.counts).reduce((sum, count) => sum + count, 0));
  const approved = await store.list(999, "approved");
  assert.equal(approved.page, approved.pages);
  assert.ok(approved.records.every((record) => record.status === "approved"));
  const response = await handlers(admin).list(new Request(origin + "/api/admin/seller-kyc?status=invalid&page=0"));
  assert.equal(response.status, 400);
});

function decryptFolderFile(path: string, context: string) {
  const [format, iv, tag, body] = readFileSync(path, "utf8").split(".");
  assert.equal(format, "v1");
  const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]);
}

test("every seller gets a private folder containing encrypted information, history and all proofs", async () => {
  const first = actor(), second = actor();
  const a = await store.submit(first, input, files);
  const b = await store.submit(second, { ...input, storeName: "Another Seller" }, files);
  assert.equal(a.folderStatus, "synced");
  assert.notEqual(a.id, b.id);
  const folder = join(storage, a.id);
  assert.ok(existsSync(join(storage, b.id, "seller-info.enc")));
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(join(folder, "seller-info.enc")).mode & 0o777, 0o600);
  const encrypted = readFileSync(join(folder, "seller-info.enc"), "utf8");
  assert.ok(!encrypted.includes(input.accountNumber));
  assert.ok(!encrypted.includes(first.email));
  const snapshot = JSON.parse(decryptFolderFile(join(folder, "seller-info.enc"), `kyc:${a.id}:folder`).toString("utf8"));
  assert.equal(snapshot.ownerId, first.id);
  assert.equal(snapshot.details.accountNumber, "001234567890");
  assert.equal(snapshot.details.pan, input.pan);
  assert.equal(snapshot.details.consentVersion, "seller-kyc-v1");
  assert.equal(snapshot.history[0].action, "submitted");
  assert.equal(snapshot.documents.length, 2);
  assert.equal(readdirSync(join(folder, "documents")).length, 2);
  for (const proof of a.documents) {
    const filename = `${proof.kind === "panProof" ? "pan-proof" : "bank-proof"}-${proof.id}.enc`;
    const path = join(folder, "documents", filename);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.deepEqual(new Uint8Array(decryptFolderFile(path, `kyc:${a.id}:document:${proof.id}`)), image);
  }
  const approved = await store.review(admin, a.id, { version: a.version, action: "approve", note: "Reviewed proof details." });
  const updated = JSON.parse(decryptFolderFile(join(folder, "seller-info.enc"), `kyc:${a.id}:folder`).toString("utf8"));
  assert.equal(updated.status, "approved");
  assert.equal(updated.version, approved.version);
  assert.equal(updated.reviewNote, "Reviewed proof details.");
  assert.equal(updated.history.at(-1).action, "approve");
  assert.equal(readdirSync(join(folder, "versions")).length, 2);
  await assert.rejects(async () => decryptFolderFile(join(folder, "seller-info.enc"), `kyc:${b.id}:folder`));
});

test("bank changes preserve previous proofs in the same seller folder and a restart repairs a missing folder", async () => {
  const seller = actor();
  const original = await store.submit(seller, input, files);
  const revised = await store.submit(seller, { ...input, version: String(original.version), accountNumber: "001234567899", confirmAccountNumber: "001234567899" }, { bankProof: files.bankProof });
  const folder = join(storage, original.id);
  assert.equal(readdirSync(join(folder, "documents")).length, 3);
  const snapshot = JSON.parse(decryptFolderFile(join(folder, "seller-info.enc"), `kyc:${original.id}:folder`).toString("utf8"));
  assert.equal(snapshot.details.accountNumber, "001234567899");
  assert.equal(snapshot.documents.filter((document: { active: number }) => document.active === 0).length, 1);
  rmSync(folder, { recursive: true });
  const restarted = new SellerKycStore(database, key, storage);
  assert.equal((await restarted.own(seller))?.folderStatus, "synced");
  assert.ok(existsSync(join(folder, "seller-info.enc")));
  assert.equal(readdirSync(join(folder, "documents")).length, 3);
  assert.equal((await restarted.own(seller))?.version, revised.version);
});

test("failed disk writes preserve the committed KYC, expose pending sync and recover without resubmission", async (context) => {
  const blocked = join(directory, "unavailable-storage");
  writeFileSync(blocked, "This is a file, not a writable folder.");
  context.mock.method(console, "error", () => {});
  const failing = new SellerKycStore(database, key, blocked);
  const seller = actor();
  const submitted = await failing.submit(seller, input, files);
  assert.equal(submitted.status, "submitted");
  assert.equal(submitted.folderStatus, "pending");
  assert.equal(database.prepare("SELECT pending FROM seller_kyc_folder_state WHERE seller_id = ?").get(submitted.id)!.pending, 1);
  assert.ok((await failing.list(1, "all")).records.some((record) => record.id === submitted.id && record.folderStatus === "pending"));
  rmSync(blocked);
  const recovered = await failing.own(seller);
  assert.equal(recovered?.folderStatus, "synced");
  assert.equal(recovered?.version, 1);
  assert.ok(existsSync(join(blocked, submitted.id, "seller-info.enc")));
});

test("seller folders reject public locations, traversal and symbolic links", () => {
  assert.throws(() => new SellerFolders(join(process.cwd(), "public", "sellers")), KycError);
  const root = join(directory, "path-tests");
  const folders = new SellerFolders(root);
  const seller = randomUUID(), revision = randomUUID();
  assert.throws(() => folders.write("../escape", revision, "encrypted", []));
  assert.throws(() => folders.write(seller, revision, "encrypted", [{ id: "../escape", kind: "panProof", payload: "encrypted" }]));
  folders.prepare();
  const target = join(directory, "external-target");
  mkdirSync(target);
  symlinkSync(target, join(root, seller));
  assert.throws(() => folders.write(seller, revision, "encrypted", []));
  assert.deepEqual(readdirSync(target), []);
  const linkedRoot = join(directory, "linked-storage");
  symlinkSync(target, linkedRoot);
  assert.throws(() => new SellerFolders(linkedRoot).prepare());
});

test("invalid and conflicting submissions never publish a new seller folder", async () => {
  const before = readdirSync(storage).length;
  const seller = actor();
  await assert.rejects(store.submit(seller, { ...input, ifsc: "invalid" }, files), KycError);
  assert.equal(await store.own(seller), null);
  assert.equal(readdirSync(storage).length, before);
});

test("setup backfills existing seller records without changing their submitted data", async () => {
  const seller = actor();
  const record = await store.submit(seller, input, files);
  const payload = database.prepare("SELECT payload FROM seller_kyc WHERE id = ?").get(record.id)!.payload;
  database.prepare("DELETE FROM seller_kyc_folder_state WHERE seller_id = ?").run(record.id);
  rmSync(join(storage, record.id), { recursive: true });
  await store.migrate();
  const result = await store.syncFolders();
  assert.equal(result.pending, 0);
  assert.ok(result.synced > 0);
  assert.ok(existsSync(join(storage, record.id, "seller-info.enc")));
  assert.equal(database.prepare("SELECT payload FROM seller_kyc WHERE id = ?").get(record.id)!.payload, payload);
  const recovered = await store.own(seller);
  assert.equal(recovered?.folderStatus, "synced");
  assert.equal(recovered?.version, record.version);
});
