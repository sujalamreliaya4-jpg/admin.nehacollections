import "server-only";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { auth } from "./auth";
import { authDatabase, authOptions } from "./auth-config";
import { createKycHandlers } from "./seller-kyc-http";
import { SellerKycStore } from "./seller-kyc-store";
import { sellerStoragePath } from "./seller-folders";

let store: SellerKycStore | undefined;
let database: typeof authDatabase | undefined;
export function kycStore() {
  if (store) return store;
  if (!database) {
    // Keep KYC transactions off Better Auth's SQLite connection.
    database = authDatabase instanceof DatabaseSync
      ? new DatabaseSync(resolve(/* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH || ".data/auth.sqlite"))
      : authDatabase;
    if (database instanceof DatabaseSync) database.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }
  return store = new SellerKycStore(database, process.env.KYC_ENCRYPTION_KEY ?? "", sellerStoragePath());
}
export const kycHandlers = createKycHandlers(
  kycStore,
  async (request) => {
    const session = await auth.api.getSession({ headers: request.headers });
    return session ? { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role } : null;
  },
  authOptions.trustedOrigins,
);
