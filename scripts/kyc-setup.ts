import { appendFileSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import nextEnv from "@next/env";
import { SellerKycStore } from "../lib/seller-kyc-store.ts";
import { sellerStoragePath } from "../lib/seller-folders.ts";

nextEnv.loadEnvConfig(process.cwd());
const { values } = parseArgs({ options: { local: { type: "boolean" } } });
if (values.local) {
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) throw new Error("--local is only for the local development database.");
  if (!process.env.KYC_ENCRYPTION_KEY) {
    const key = randomBytes(32).toString("hex");
    appendFileSync(".env.local", `\nKYC_ENCRYPTION_KEY=${key}\n`, { mode: 0o600 });
    chmodSync(".env.local", 0o600);
    process.env.KYC_ENCRYPTION_KEY = key;
  }
  if (!process.env.SELLER_STORAGE_PATH) {
    const root = sellerStoragePath();
    appendFileSync(".env.local", `\nSELLER_STORAGE_PATH=${JSON.stringify(root)}\n`, { mode: 0o600 });
    chmodSync(".env.local", 0o600);
    process.env.SELLER_STORAGE_PATH = root;
  }
}
const { authDatabase } = await import("../lib/auth-config.ts");
try {
  const store = new SellerKycStore(authDatabase, process.env.KYC_ENCRYPTION_KEY ?? "", sellerStoragePath());
  await store.migrate();
  const result = await store.syncFolders();
  if (result.pending) throw new Error(`${result.pending} seller folders are pending. Database records are preserved; fix storage access and run kyc:setup again.`);
  console.log(`Seller KYC storage ready; ${result.synced} private seller folders synchronized. Keep the encryption key backed up privately.`);
} finally {
  if (authDatabase instanceof DatabaseSync) authDatabase.close();
  else await authDatabase.end();
}
