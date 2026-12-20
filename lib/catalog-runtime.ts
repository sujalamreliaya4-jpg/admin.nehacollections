import "server-only";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { auth } from "./auth";
import { authDatabase, authOptions } from "./auth-config";
import { CatalogStore } from "./catalog-store";
import { createCatalogHandlers } from "./catalog-http";

let store: CatalogStore | undefined;
function catalogStore() {
  if (!store) {
    const database = authDatabase instanceof DatabaseSync
      ? new DatabaseSync(resolve(/* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH || ".data/auth.sqlite"))
      : authDatabase;
    if (database instanceof DatabaseSync) database.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    store = new CatalogStore(database);
  }
  return store;
}
export const catalogHandlers = createCatalogHandlers(catalogStore, async (request) => {
  const session = await auth.api.getSession({ headers: request.headers });
  return session ? { id: session.user.id, role: session.user.role } : null;
}, authOptions.trustedOrigins);
