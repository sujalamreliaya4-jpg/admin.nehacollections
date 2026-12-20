import "server-only";
import { auth } from "./auth";
import { authOptions } from "./auth-config";
import { commerceStore } from "./commerce-runtime";
import { RetailStore } from "./retail-store";
import { createRetailHandlers } from "./retail-http";
const store = () => new RetailStore(commerceStore().db);
export const retailHandlers = createRetailHandlers({store, origins: authOptions.trustedOrigins, session: async request => {
  const session = await auth.api.getSession({headers: request.headers});
  return session ? {id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role, sessionId: session.session.id, emailVerified: session.user.emailVerified} : null;
}});
