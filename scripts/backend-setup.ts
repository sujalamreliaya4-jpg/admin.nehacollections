import { DatabaseSync } from "node:sqlite";
import nextEnv from "@next/env";
import { CatalogStore } from "../lib/catalog-store.ts";
import { CommerceDatabase } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync } from "node:fs";
import { SellerKycStore } from "../lib/seller-kyc-store.ts";
import { sellerStoragePath } from "../lib/seller-folders.ts";

nextEnv.loadEnvConfig(process.cwd());
const { authDatabase } = await import("../lib/auth-config.ts");
if (!process.env.COMMERCE_ENCRYPTION_KEY && process.env.NODE_ENV !== "production" && !process.env.DATABASE_URL) {
  if (authDatabase instanceof DatabaseSync && authDatabase.prepare("SELECT name FROM sqlite_master WHERE name='metusk_license'").get() && Number(authDatabase.prepare("SELECT COUNT(*) AS n FROM metusk_license").get()?.n) > 0) throw new Error("Existing licences need their original COMMERCE_ENCRYPTION_KEY. Restore its backup; setup will not replace it.");
  process.env.COMMERCE_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  appendFileSync(".env.local", `\nCOMMERCE_ENCRYPTION_KEY=${process.env.COMMERCE_ENCRYPTION_KEY}\n`, { mode: 0o600 });
  chmodSync(".env.local", 0o600);
  console.log("Created a private local commerce encryption key. Back up .env.local separately from the database.");
}
if (!/^[a-f0-9]{64}$/i.test(process.env.COMMERCE_ENCRYPTION_KEY ?? "")) throw new Error("Configure COMMERCE_ENCRYPTION_KEY as 64 hex characters before backend setup.");
try {
  await new CatalogStore(authDatabase).migrate();
  await new CommerceStore(new CommerceDatabase(authDatabase), process.env.COMMERCE_ENCRYPTION_KEY).migrate();
  await new SellerKycStore(authDatabase, process.env.KYC_ENCRYPTION_KEY ?? "", sellerStoragePath()).migrate();
  console.log("Catalogue, customers, orders, payments, refunds, licences, seller ledger, payouts, uploads and analytics database ready. No demo records were added.");
} finally {
  if (authDatabase instanceof DatabaseSync) authDatabase.close();
  else await authDatabase.end();
}
