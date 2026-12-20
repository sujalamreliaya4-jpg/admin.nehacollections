import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Pool, PoolClient } from "pg";
import { SellerFolders } from "./seller-folders.ts";
import {
  KycError, kycDocumentKinds, parseKycVersion, publicKycDetails, validateKycDetails, validateKycImage, validateKycReview,
} from "./seller-kyc.ts";
import type { KycDetails, KycDocument, KycDocumentKind, KycList, KycRecord, KycStatus, KycSummary } from "./seller-kyc.ts";

type SqlValue = string | number | null;
type Connection = DatabaseSync | PoolClient;
type KycRow = {
  id: string; owner_id: string; version: number; status: KycStatus; payload: string;
  submitted_at: string; updated_at: string; reviewed_at: string | null; review_note: string | null;
  folder_pending?: number;
};
type DocumentRow = KycDocument & { seller_id: string; payload: string };
export type KycActor = { id: string; name: string; email: string; role: string };
export type KycFiles = Partial<Record<KycDocumentKind, { bytes: Uint8Array; mime: string }>>;

export class SellerKycStore {
  private database: DatabaseSync | Pool;
  private key: Buffer;
  private folders: SellerFolders;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(database: DatabaseSync | Pool, encryptionKey: string, storageRoot: string) {
    if (!/^[a-f\d]{64}$/i.test(encryptionKey)) throw new KycError("Seller KYC storage is not configured. Contact the workspace owner.", 503);
    this.database = database;
    this.key = Buffer.from(encryptionKey, "hex");
    this.folders = new SellerFolders(storageRoot);
  }

  private seal(bytes: Uint8Array, context: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
  }

  private open(payload: string, context: string) {
    const [version, iv, tag, encrypted, extra] = payload.split(".");
    if (version !== "v1" || !iv || !tag || !encrypted || extra !== undefined) throw new Error("Invalid encrypted KYC record");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]);
  }

  private async query<T>(connection: Connection, sql: string, values: SqlValue[] = []): Promise<T[]> {
    if (connection instanceof DatabaseSync) {
      const bindings: SqlValue[] = [];
      const sqliteSql = sql.replace(/\$(\d+)/g, (_, index: string) => { bindings.push(values[Number(index) - 1]); return "?"; });
      return connection.prepare(sqliteSql).all(...bindings) as T[];
    }
    return (await connection.query(sql, values)).rows as T[];
  }

  private run<T>(operation: (connection: Connection) => Promise<T>, write = false): Promise<T> {
    const execute = async () => {
      const connection = this.database instanceof DatabaseSync ? this.database : await this.database.connect();
      try {
        if (write) await this.query(connection, connection instanceof DatabaseSync ? "BEGIN IMMEDIATE" : "BEGIN");
        const result = await operation(connection);
        if (write) await this.query(connection, "COMMIT");
        return result;
      } catch (error) {
        if (write) {
          try { await this.query(connection, "ROLLBACK"); } catch { /* The original failure is more useful. */ }
        }
        throw error;
      } finally {
        if (!(connection instanceof DatabaseSync)) connection.release();
      }
    };
    if (!(this.database instanceof DatabaseSync)) return execute();
    // SQLite shares one connection: serialize reads too so uncommitted changes cannot escape.
    const result = this.queue.then(execute);
    this.queue = result.catch(() => {});
    return result;
  }

  async migrate() {
    await this.run(async (connection) => {
      for (const sql of [
        `CREATE TABLE IF NOT EXISTS seller_kyc (
          id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES metusk_admin_user(id),
          version INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('submitted','changes_requested','approved','rejected')),
          payload TEXT NOT NULL, submitted_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          reviewed_at TEXT, review_note TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS seller_kyc_document (
          id TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES seller_kyc(id), kind TEXT NOT NULL CHECK(kind IN ('panProof','bankProof')),
          name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, payload TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
        )`,
        `CREATE TABLE IF NOT EXISTS seller_kyc_audit (
          id TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES seller_kyc(id), actor_id TEXT NOT NULL REFERENCES metusk_admin_user(id),
          action TEXT NOT NULL, created_at TEXT NOT NULL, note TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS seller_kyc_folder_state (
          seller_id TEXT PRIMARY KEY REFERENCES seller_kyc(id), revision TEXT NOT NULL,
          pending INTEGER NOT NULL DEFAULT 1 CHECK(pending IN (0,1))
        )`,
        "CREATE INDEX IF NOT EXISTS seller_kyc_status_date ON seller_kyc(status, submitted_at)",
        "CREATE INDEX IF NOT EXISTS seller_kyc_audit_seller ON seller_kyc_audit(seller_id, created_at)",
        "CREATE INDEX IF NOT EXISTS seller_kyc_audit_actor ON seller_kyc_audit(actor_id, created_at)",
        "CREATE UNIQUE INDEX IF NOT EXISTS seller_kyc_current_proof ON seller_kyc_document(seller_id, kind) WHERE active = 1",
        `INSERT INTO seller_kyc_folder_state(seller_id, revision, pending)
          SELECT id, id, 1 FROM seller_kyc WHERE 1 = 1 ON CONFLICT(seller_id) DO NOTHING`,
      ]) await this.query(connection, sql);
    }, true);
    this.folders.prepare();
  }

  private details(row: KycRow): KycDetails {
    return JSON.parse(this.open(row.payload, `kyc:${row.id}:details`).toString("utf8")) as KycDetails;
  }

  private summary(row: KycRow): KycSummary {
    const details = publicKycDetails(this.details(row));
    return {
      id: row.id, version: row.version, status: row.status, submittedAt: row.submitted_at, updatedAt: row.updated_at,
      storeName: details.storeName, legalName: details.legalName, email: details.email, maskedPan: details.maskedPan,
      maskedAccountNumber: details.maskedAccountNumber, bankName: details.bankName, providerStatus: "not_connected",
      folderStatus: row.folder_pending === 0 ? "synced" : "pending",
    };
  }

  private async record(connection: Connection, row: KycRow): Promise<KycRecord> {
    const documents = await this.query<KycDocument>(connection, "SELECT id, kind, name, mime, size FROM seller_kyc_document WHERE seller_id = $1 AND active = 1 ORDER BY kind", [row.id]);
    const history = await this.query<{ id: string; action: string; actorName: string; at: string; note: string }>(connection,
      `SELECT a.id, a.action, u.name AS "actorName", a.created_at AS "at", a.note FROM seller_kyc_audit a
       JOIN metusk_admin_user u ON u.id = a.actor_id WHERE a.seller_id = $1 ORDER BY a.created_at, a.id`, [row.id]);
    const [folder] = await this.query<{ pending: number }>(connection, "SELECT pending FROM seller_kyc_folder_state WHERE seller_id = $1", [row.id]);
    return {
      ...this.summary({ ...row, folder_pending: folder?.pending ?? 1 }), details: publicKycDetails(this.details(row)), documents,
      reviewedAt: row.reviewed_at, reviewNote: row.review_note ? JSON.parse(this.open(row.review_note, `kyc:${row.id}:review`).toString("utf8")).note as string : "",
      history: history.map(({ id, note, ...entry }) => ({ ...entry, note: JSON.parse(this.open(note, `kyc:${row.id}:audit:${id}`).toString("utf8")).note as string })),
    };
  }

  private async audit(connection: Connection, sellerId: string, actorId: string, action: string, note: string, at: string) {
    const id = randomUUID();
    // Wrap notes so empty approvals still produce authenticated ciphertext.
    const encrypted = this.seal(Buffer.from(JSON.stringify({ note })), `kyc:${sellerId}:audit:${id}`);
    await this.query(connection, "INSERT INTO seller_kyc_audit(id, seller_id, actor_id, action, created_at, note) VALUES ($1,$2,$3,$4,$5,$6)", [id, sellerId, actorId, action, at, encrypted]);
    await this.query(connection, `INSERT INTO seller_kyc_folder_state(seller_id, revision, pending) VALUES ($1,$2,1)
      ON CONFLICT(seller_id) DO UPDATE SET revision = $2, pending = 1`, [sellerId, id]);
  }

  private async syncFolder(id: string, force = false): Promise<boolean> {
    try {
      return await this.run(async (connection) => {
        const lock = connection instanceof DatabaseSync ? "" : " FOR UPDATE";
        const [state] = await this.query<{ revision: string; pending: number }>(connection, `SELECT revision, pending FROM seller_kyc_folder_state WHERE seller_id = $1${lock}`, [id]);
        if (!state) throw new Error("Missing seller folder state");
        if (!force && state.pending === 0 && this.folders.hasSnapshot(id)) return true;
        const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE id = $1", [id]);
        const documents = await this.query<DocumentRow & { active: number }>(connection, "SELECT * FROM seller_kyc_document WHERE seller_id = $1 ORDER BY id", [id]);
        const information = {
          ...await this.record(connection, row), ownerId: row.owner_id, details: this.details(row), folderStatus: "synced",
          documents: documents.map(({ payload: _payload, ...document }) => document),
        };
        const encrypted = this.seal(Buffer.from(JSON.stringify(information)), `kyc:${id}:folder`);
        this.folders.write(id, state.revision, encrypted, documents);
        await this.query(connection, "UPDATE seller_kyc_folder_state SET pending = 0 WHERE seller_id = $1 AND revision = $2", [id, state.revision]);
        return true;
      }, true);
    } catch (error) {
      // The committed database remains the source for recovery if disk writes fail.
      console.error("Private seller folder sync pending", error instanceof Error ? error.name : "Unknown error");
      await this.run(async (connection) => { await this.query(connection, "UPDATE seller_kyc_folder_state SET pending = 1 WHERE seller_id = $1", [id]); }, true);
      return false;
    }
  }

  private async withFolder(record: KycRecord | null) {
    if (record) record.folderStatus = await this.syncFolder(record.id) ? "synced" : "pending";
    return record;
  }

  async syncFolders() {
    const rows = await this.run((connection) => this.query<{ id: string }>(connection, "SELECT id FROM seller_kyc ORDER BY id"));
    let synced = 0;
    for (const row of rows) if (await this.syncFolder(row.id, true)) synced++;
    return { synced, pending: rows.length - synced };
  }

  async own(actor: KycActor) {
    return this.withFolder(await this.run(async (connection) => {
      const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE owner_id = $1", [actor.id]);
      return row ? this.record(connection, row) : null;
    }));
  }

  async list(page: number, status: KycStatus | "all"): Promise<KycList> {
    return this.run(async (connection) => {
      const counts = { submitted: 0, changes_requested: 0, approved: 0, rejected: 0 };
      const grouped = await this.query<{ status: KycStatus; count: string | number }>(connection, "SELECT status, COUNT(*) AS count FROM seller_kyc GROUP BY status");
      for (const group of grouped) counts[group.status] = Number(group.count);
      const total = status === "all" ? Object.values(counts).reduce((sum, count) => sum + count, 0) : counts[status];
      const pages = Math.max(1, Math.ceil(total / 20));
      const current = Math.min(page, pages);
      const values: SqlValue[] = status === "all" ? [] : [status];
      const where = status === "all" ? "" : "WHERE k.status = $1";
      const rows = await this.query<KycRow>(connection, `SELECT k.*, COALESCE(s.pending,1) AS folder_pending FROM seller_kyc k
        LEFT JOIN seller_kyc_folder_state s ON s.seller_id = k.id ${where} ORDER BY k.submitted_at DESC, k.id LIMIT 20 OFFSET $${values.length + 1}`, [...values, (current - 1) * 20]);
      return { records: rows.map((row) => this.summary(row)), page: current, pages, total, counts };
    });
  }

  async settlementVerification(ownerId: string) {
    return this.run(async (connection) => {
      const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE owner_id=$1", [ownerId]);
      if (!row) throw new KycError("Seller KYC not found.", 404);
      const details = this.details(row);
      return { version: row.version, status: row.status, email: details.email, accountNumber: details.accountNumber, ifsc: details.ifsc, accountHolder: details.accountHolder };
    });
  }

  async get(id: string) {
    return (await this.withFolder(await this.run(async (connection) => {
      const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE id = $1", [id]);
      if (!row) throw new KycError("KYC submission not found.", 404);
      return this.record(connection, row);
    })))!;
  }

  async submit(actor: KycActor, input: Record<string, unknown>, files: KycFiles): Promise<KycRecord> {
    return (await this.withFolder(await this.run(async (connection) => {
      const [attempts] = await this.query<{ count: string | number }>(connection,
        "SELECT COUNT(*) AS count FROM seller_kyc_audit WHERE actor_id = $1 AND action IN ('submitted','resubmitted') AND created_at > $2",
        [actor.id, new Date(Date.now() - 10 * 60_000).toISOString()]);
      if (Number(attempts.count) >= 5) throw new KycError("Too many submissions. Wait 10 minutes before trying again.", 429);
      const [existing] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE owner_id = $1", [actor.id]);
      if (parseKycVersion(input.version) !== (existing?.version ?? 0)) throw new KycError("This KYC changed elsewhere. Reload before submitting again.", 409);
      const before = existing ? this.details(existing) : undefined;
      const details = validateKycDetails(input, actor.email, before);
      const existingDocuments = existing ? await this.query<KycDocument>(connection, "SELECT id, kind FROM seller_kyc_document WHERE seller_id = $1 AND active = 1", [existing.id]) : [];
      for (const kind of kycDocumentKinds) {
        if (files[kind]) validateKycImage(files[kind].bytes, files[kind].mime);
        const changed = kind === "panProof" ? before?.pan !== details.pan :
          before?.accountNumber !== details.accountNumber || before?.ifsc !== details.ifsc || before?.accountHolder !== details.accountHolder;
        if (!files[kind] && (changed || !existingDocuments.some((doc) => doc.kind === kind))) throw new KycError(`Upload ${kind === "panProof" ? "PAN" : "bank"} proof for the details you submitted.`);
      }
      const id = existing?.id ?? randomUUID();
      const now = new Date().toISOString();
      const payload = this.seal(Buffer.from(JSON.stringify(details)), `kyc:${id}:details`);
      let rows: { id: string }[];
      if (existing) {
        rows = await this.query(connection, `UPDATE seller_kyc SET payload = $1, status = 'submitted', version = version + 1,
          submitted_at = $2, updated_at = $2, reviewed_at = NULL, review_note = NULL WHERE id = $3 AND version = $4 RETURNING id`, [payload, now, id, existing.version]);
      } else {
        rows = await this.query(connection, `INSERT INTO seller_kyc(id, owner_id, version, status, payload, submitted_at, updated_at)
          VALUES ($1,$2,1,'submitted',$3,$4,$4) ON CONFLICT(owner_id) DO NOTHING RETURNING id`, [id, actor.id, payload, now]);
      }
      if (!rows.length) throw new KycError("This KYC changed elsewhere. Reload before submitting again.", 409);
      for (const kind of kycDocumentKinds) {
        const file = files[kind];
        if (!file) continue;
        const docId = randomUUID();
        const name = `${kind === "panProof" ? "pan-proof" : "bank-proof"}.${file.mime === "image/png" ? "png" : "jpg"}`;
        const encrypted = this.seal(file.bytes, `kyc:${id}:document:${docId}`);
        await this.query(connection, "UPDATE seller_kyc_document SET active = 0 WHERE seller_id = $1 AND kind = $2 AND active = 1", [id, kind]);
        await this.query(connection, "INSERT INTO seller_kyc_document(id,seller_id,kind,name,mime,size,payload) VALUES ($1,$2,$3,$4,$5,$6,$7)", [docId, id, kind, name, file.mime, file.bytes.length, encrypted]);
      }
      await this.audit(connection, id, actor.id, existing ? "resubmitted" : "submitted", `Seller submitted details and ${details.consentVersion} consent for review.`, now);
      const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE id = $1", [id]);
      return this.record(connection, row);
    }, true)))!;
  }

  async review(actor: KycActor, id: string, input: Record<string, unknown>) {
    if (actor.role !== "admin") throw new KycError("Administrator access is required.", 403);
    return (await this.withFolder(await this.run(async (connection) => {
      const [row] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE id = $1", [id]);
      if (!row) throw new KycError("KYC submission not found.", 404);
      if (row.owner_id === actor.id) throw new KycError("You cannot review your own KYC submission.", 403);
      if (parseKycVersion(input.version) !== row.version) throw new KycError("This KYC changed elsewhere. Refresh before reviewing.", 409);
      const review = validateKycReview(row.status, input);
      const now = new Date().toISOString();
      const note = this.seal(Buffer.from(JSON.stringify({ note: review.note })), `kyc:${id}:review`);
      const updated = await this.query(connection, `UPDATE seller_kyc SET status = $1, review_note = $2, reviewed_at = $3,
        updated_at = $3, version = version + 1 WHERE id = $4 AND version = $5 RETURNING id`, [review.status, note, now, id, row.version]);
      if (!updated.length) throw new KycError("This KYC changed elsewhere. Refresh before reviewing.", 409);
      await this.audit(connection, id, actor.id, review.action, review.note, now);
      const [next] = await this.query<KycRow>(connection, "SELECT * FROM seller_kyc WHERE id = $1", [id]);
      return this.record(connection, next);
    }, true)))!;
  }

  async document(actor: KycActor, sellerId: string | null, documentId: string) {
    const file = await this.run(async (connection) => {
      const [document] = await this.query<DocumentRow & { owner_id: string }>(connection,
        `SELECT d.*, k.owner_id FROM seller_kyc_document d JOIN seller_kyc k ON k.id = d.seller_id WHERE d.id = $1`, [documentId]);
      if (!document || (sellerId ? actor.role !== "admin" || document.seller_id !== sellerId : document.owner_id !== actor.id)) throw new KycError("Document not found.", 404);
      const bytes = this.open(document.payload, `kyc:${document.seller_id}:document:${document.id}`);
      await this.audit(connection, document.seller_id, actor.id, "document_accessed", `Accessed ${document.kind === "panProof" ? "PAN" : "bank"} proof.`, new Date().toISOString());
      return { bytes, name: document.name, mime: document.mime, seller: document.seller_id };
    }, true);
    await this.syncFolder(file.seller);
    const { seller: _seller, ...download } = file;
    return download;
  }
}
