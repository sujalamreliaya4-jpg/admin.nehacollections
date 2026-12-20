import { DatabaseSync } from "node:sqlite";
import type { Pool, PoolClient } from "pg";
import { CommerceError } from "./commerce.ts";

export type Connection = DatabaseSync | PoolClient;
export type Binding = string | number | null;
export async function query<T = Record<string, unknown>>(connection: Connection, sql: string, values: Binding[] = []): Promise<T[]> {
  if (connection instanceof DatabaseSync) {
    const bindings: Binding[] = [];
    const statement = sql.replace(/\$(\d+)/g, (_, i: string) => { bindings.push(values[Number(i) - 1]); return "?"; });
    return connection.prepare(statement).all(...bindings) as T[];
  }
  const result=await connection.query(sql,values);
  for(const field of result.fields.filter(field=>field.dataTypeID===20))for(const row of result.rows){if(row[field.name]===null)continue;const value=Number(row[field.name]);if(!Number.isSafeInteger(value))throw new CommerceError("A database total exceeds the supported integer range.",503);row[field.name]=value;}
  return result.rows as T[];
}
export class CommerceDatabase {
  private database: DatabaseSync | Pool;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(database: DatabaseSync | Pool) { this.database = database; }
  run<T>(operation: (connection: Connection) => Promise<T>, write = false): Promise<T> {
    const execute = async () => {
      const c = this.database instanceof DatabaseSync ? this.database : await this.database.connect();
      try {
        // Financial transitions share one database lock, including across PostgreSQL workers.
        if (write) { await query(c, c instanceof DatabaseSync ? "BEGIN IMMEDIATE" : "BEGIN"); if (!(c instanceof DatabaseSync)) await query(c, "SELECT pg_advisory_xact_lock(71232915)"); }
        const result = await operation(c);
        if (write) await query(c, "COMMIT");
        return result;
      } catch (error) {
        if (write) { try { await query(c, "ROLLBACK"); } catch { /* Keep the original error. */ } }
        if (error && typeof error === "object" && ("code" in error && error.code === "23505" || error instanceof Error && error.message.includes("UNIQUE constraint failed"))) throw new CommerceError("This record already exists. Refresh before trying again.", 409);
        throw error;
      } finally { if (!(c instanceof DatabaseSync)) c.release(); }
    };
    if (!(this.database instanceof DatabaseSync)) return execute();
    const result = this.queue.then(execute); this.queue = result.catch(() => {}); return result;
  }
}
